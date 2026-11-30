'use strict';
const {randomUUID,createHash}=require('node:crypto');
const path=require('node:path');
const fs=require('node:fs');
const {prohibitsChinese}=require('./core.cjs');
const {translationAccess,messageAge,incomingAction,incomingPriority,nativeStagedPlatform,sendMode}=require('./renderer/translation-policy.js');
const {normalizeGuestDiagnostics}=require('./diagnostics.cjs');
const {TranslationCache}=require('./translation-cache.cjs');
const {AtomicWriter}=require('./atomic-writer.cjs');
const {TranslationQueue}=require('./translation-queue.cjs');
const {MAX_REPLY_CONTEXT_CHARS,formatReplyContext}=require('./smart-reply.cjs');
const SMART_REPLY_ERRORS=Object.freeze({
  AI_CONFIG:'请在全局设置的“AI 助手服务”中检查已保存的地址、模型和凭据；草稿已保留',
  AI_INPUT:'智能回复请求内容无效或超过本地长度上限；草稿已保留',
  AI_NETWORK:'无法连接 AI 服务，请检查网络连接；草稿已保留',
  AI_TIMEOUT:'AI 服务响应超时，请稍后重试；草稿已保留',
  AI_CANCELLED:'本次智能回复已取消；草稿已保留',
  AI_INVALID_RESPONSE:'AI 服务返回的内容格式无法识别；草稿已保留',
  AI_INCOMPLETE:'AI 连接提前结束，回答未完成；草稿已保留',
  AI_REFUSED:'AI 服务拒绝生成这次回复；草稿已保留',
  AI_LIMIT:'AI 回答超过长度或响应大小上限；草稿已保留',
  AI_UNKNOWN:'AI 请求处理出现未知错误；草稿已保留',
  SMART_REPLY_BUSY:'当前账号正在生成智能回复，请等待完成；草稿已保留',
  SMART_REPLY_CONTEXT_LIMIT:'所选消息超过智能回复的上下文长度上限，请缩短或选择其它消息；草稿已保留',
  SMART_REPLY_CONTEXT_INVALID:'当前消息上下文格式无法确认，请重新选择消息；草稿已保留',
  SMART_REPLY_CONTEXT_UNAVAILABLE:'当前消息上下文尚未准备好，请重新选择消息后重试；草稿已保留',
  SMART_REPLY_CONTEXT_CHANGED:'消息、草稿或聊天对象已变化，本次智能回复未回填；草稿已保留',
  SMART_REPLY_FILL_FAILED:'AI 已生成回复，但网页输入框未确认回填；草稿已保留',
  SMART_REPLY_CANCELLED:'会话或配置已变化，智能回复已取消；草稿已保留',
  SMART_REPLY_FAILED:'智能回复未完成（未知错误）；草稿已保留'
});
function smartReplyError(error,fallback='SMART_REPLY_FAILED') {
  let code=error?.code;
  if(code==='SERVICE_CONFIG_CHANGED')code='SMART_REPLY_CANCELLED';
  if(!Object.hasOwn(SMART_REPLY_ERRORS,code)&&code!=='AI_HTTP')code=error?.name==='TimeoutError'?'AI_TIMEOUT':error?.name==='AbortError'?'AI_CANCELLED':fallback;
  if(!Object.hasOwn(SMART_REPLY_ERRORS,code)&&code!=='AI_HTTP')code='SMART_REPLY_FAILED';
  const status=code==='AI_HTTP'&&Number.isInteger(error?.status)&&error.status>=100&&error.status<=599?error.status:null;
  const reason=status?({401:'AI 服务密钥无效或无权限',403:'AI 服务拒绝访问',429:'AI 服务额度或请求频率受限'}[status]||'AI 服务拒绝了请求'):'AI 服务请求失败';
  return Object.assign(new Error(code==='AI_HTTP'?`${reason}${status?`（HTTP ${status}）`:''}；草稿已保留`:SMART_REPLY_ERRORS[code]),{code,...(status?{status}:{})});
}
const BLOCKED_SEND_MESSAGES=Object.freeze({
  'composer-unavailable':'未识别当前聊天输入框，发送已暂停，草稿已保留。',
  'send-control-unavailable':'未识别当前网页发送按钮，发送已暂停，草稿已保留。',
  'send-state-unavailable':'网页回车发送设置尚未就绪，草稿已保留；请等待页面就绪或使用发送按钮。',
  'unidentified-conversation':'当前聊天对象或会话类型未可靠识别，翻译发送已暂停，草稿已保留。',
  'conversation-conflict':'聊天对象正在切换或页面中的对象不一致，本次未发送，草稿已保留；请待当前聊天稳定后重试。',
  'conversation-unavailable':'当前聊天对象识别暂不可用，本次未发送，草稿已保留；请等待页面就绪后重试。',
  'context-loading':'当前聊天对象配置尚未就绪，请稍后重试；草稿已保留。',
  'group-disabled':'当前为群组或频道，群组翻译未开启；发送已暂停，草稿已保留。',
  'draft-too-long':'草稿超过12000字符，发送已暂停；请缩短后重试。',
  'translation-unavailable':'翻译服务未就绪，发送已暂停；请检查服务设置，原文未发送。',
  'chinese-prohibited':'文本含汉字，已阻止发送；请修改内容或关闭“禁止发中文”。',
  'caption-protection-unavailable':'附件发送保护尚未就绪，已阻止本次发送；请等待页面完成后重试。',
  'caption-prepare-failed':'附件附言处理未完成，未发送；请查看媒体预览中的原因，原附件和附言已保留。',
  'caption-native-not-submitted':'附件在交给原生发送前校验失败，未提交；请重新核对附件、账号和聊天对象。',
  'caption-native-uncertain':'原生附件发送失败或结果未明；请先核对聊天记录，不要直接重复发送。',
  'preparation-failed':'发送准备未完成，草稿已保留；请检查聊天对象、账号和翻译设置后重试。'
});
const CAPTION_ATTEMPT_ERRORS=new Set(['caption-prepare-failed','caption-native-not-submitted','caption-native-uncertain']);
const CAPTION_ADAPTER_PHASES=Object.freeze({configure:'初始化',next:'读取待处理附言',resolve:'批准附言',inspect:'检查预览',stage:'回填译文',invalidate:'清理待处理附言',arm:'识别发送手势',disable:'停用接入'});
const CAPTION_FAILURE_REASONS=Object.freeze({
  'account-changed':'登录账号已变化',
  'target-changed':'聊天目标已变化',
  'session-changed':'登录连接已变化',
  'media-changed':'附件内容已变化',
  'native-entry-changed':'网页原生发送入口已变化',
  'config-changed':'翻译或禁止中文设置已变化',
  'caption-changed':'图片或视频附言已变化',
  'translation-failed':'附言翻译未完成',
  'chinese-prohibited':'附言仍含汉字，已阻止发送',
  'invalid-caption':'附言格式无效或超过长度限制'
});
const CHINESE_SYMBOLS=Object.freeze({'！':'!','（':'(','）':')','【':'[','】':']','：':':','；':';','“':'"','”':'"','，':',','。':'.','？':'?'});
const normalizeChineseSymbols=text=>text.replace(/[！（）【】：；“”，。？]/g,char=>CHINESE_SYMBOLS[char]);
// Free's isSkipText is a text-shape rule, not a language detector. Only the
// proven TG K text caller and manual media-caption callers use it on send.
const skipOutgoingTranslation=text=>{const value=String(text??'').trim();return !value||/^[~|$￥^=><\s\d+\-*/.😀-🙏\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F900}-\u{1F9FF}\u{1F018}-\u{1F270}\u{1F300}-\u{1F5FF}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1FA70}-\u{1FAFF}\u{1F3FB}-\u{1F3FF}]+$/u.test(value)||/^[\s\d\p{P}\p{Emoji}❤️^]+$/u.test(value)||/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(value)||/^https?:\/\/[^\s/$.?#].[^\s]*$/.test(value)||/^(?=.*\d)(?=.*[a-zA-Z])[\da-zA-Z]{10,}$/.test(value);};
const waConversation=value=>typeof value==='string'&&value.length<=150&&/^\d+(?:-\d+)?@(?:c\.us|s\.whatsapp\.net|lid|g\.us|newsletter)$/.test(value);
const PAGE_CONTEXT_ACTIONS=new Set(['clear-translations','show-translations','hide-translations','get-diagnostics']);
const CONTEXT_ACTION_LABELS=Object.freeze({'clear-translations':'清除网页译文','show-translations':'显示译文','hide-translations':'隐藏译文','get-diagnostics':'采集聊天诊断','get-context':'读取聊天上下文','fill-draft':'填入草稿','fill-smart-reply':'填入智能回复'});

// 可信主窗口与隔离聊天 preload 之间的有限消息协议。
class ChatBridge {
  constructor({ipcMain,views,getAccount,getService,getSelectedId,translate,translateOverride,cacheFile,getCacheIdentity=()=>'',send,report,getTranslation,getSettings=()=>({}),getVoiceSettings=()=>({voiceEnabled:false,voiceAuto:false}),onUnreadRefresh=()=>{},onUnread=()=>{},onCacheState=()=>{},onSmartReply=async()=>{throw new Error('智能回复尚未接入');},getScenePosition=()=>({}),onScenePosition=async()=>{throw new Error('情感控件位置保存尚未接入');}}) {
    Object.assign(this,{views,getAccount,getService,getSelectedId,translate,translateOverride,send,report,getSettings,getVoiceSettings,onUnreadRefresh,onUnread,onCacheState,onSmartReply,getScenePosition,onScenePosition});
    this.getTranslation=getTranslation??((id)=>getAccount(id).translation);
    this.pending=new Map();this.commands=new Map();this.cache=new Map();this.inflight=new Map();this.supersededIncoming=new WeakSet();this.nativeEditing=new WeakSet();
    this.cacheWriter=cacheFile?new AtomicWriter(path.dirname(path.resolve(cacheFile))):null;
    this.cacheErrors=new Map();this.translationCache=this.makeCache(cacheFile);
    this.cacheFile=cacheFile;this.getCacheIdentity=getCacheIdentity;this.translationCaches=new Map([['',this.translationCache]]);this.captionRequests=new Map();
    this.cacheGeneration=0;this.cacheClearTask=null;this.cacheClosing=false;this.cacheCloseTask=null;
    this.cancelling=new Map();this.submitted=new Set();
    this.closed=false;this.navigationRecoveries=new WeakMap();this.translationQueue=new TranslationQueue({onChange:record=>{record.chatInFlight=this.translationQueue.active(record,'incoming');}});
    ipcMain.on('free:chat:ready',(event,payload)=>{
      const record=this.record(event);if (!record) return;
      const recovery=this.navigationRecoveries.get(record);
      if(recovery&&payload?.pageToken===recovery.pageToken)return;
      if(payload?.resumeChallenge!==undefined){
        if(!recovery?.sent||recovery.accepted||recovery.frame!==event.senderFrame||payload.resumeChallenge!==recovery.challenge||payload.pageToken===recovery.pageToken||typeof payload.pageToken!=='string'||!/^[-\w]{8,100}$/.test(payload.pageToken))return;
      }
      if(recovery)recovery.accepted=true;
      this.translationQueue.cancel(record,'网页已变化，旧翻译已取消');
      this.invalidate(record.id,'网页已更新，旧的发送确认已取消');
      record.context=null;record.chatStatus=null;record.captionAttempt=null;
      if(record.pageToken!==payload?.pageToken){record.telegramActivity=null;record.telegramUnreadRevision=0;record.hideTranslations=false;}
      this.resetUnread(record);
      record.pageToken=typeof payload?.pageToken==='string'&&/^[\w-]{8,100}$/.test(payload.pageToken)?payload.pageToken:'';
      const boundary=payload?.historyBoundary,day=new Date(boundary);
      record.historyBoundary=Number.isFinite(boundary)&&boundary>=0&&boundary<=Date.now()&&day.getHours()===0&&day.getMinutes()===0&&day.getSeconds()===0&&day.getMilliseconds()===0?boundary:null;
      record.chatRevision=(record.chatRevision??0)+1;this.configure(record);this.report(record);
      if(this.googleCooling)record.view.webContents.send('free:chat:google-cooldown',true);
    });
    ipcMain.on('free:chat:context',(event,payload)=>{
      const record=this.record(event);if (!record||!payload||typeof payload!=='object') return;
      const conversationId=typeof payload.conversationId==='string'?payload.conversationId.slice(0,500):'';
      const conversationKey=conversationId&&typeof payload.conversationKey==='string'?payload.conversationKey.slice(0,2000):'';
      const conversationType=conversationKey&&['private','group','channel'].includes(payload.conversationType)?payload.conversationType:'unknown';
      const context={conversationId,conversationKey,conversationType,reason:String(payload.reason??'').slice(0,400)};
      if (JSON.stringify(context)===JSON.stringify(record.context)) return;
      this.translationQueue.cancel(record,'聊天对象已变化，旧翻译已取消',['whatsapp','whatsapp-pure'].includes(this.getAccount(record.id).platform)?'outgoing':undefined);
      record.smartReplyController?.abort();
      this.invalidate(record.id,'当前聊天对象已变化，旧发送确认已取消');
      record.contextRevision=(record.contextRevision??0)+1;
      for (const [id,command] of this.commands) if(command.accountId===record.id&&!command.requestId&&!PAGE_CONTEXT_ACTIONS.has(command.action)) {this.commands.delete(id);clearTimeout(command.timer);command.reject(new Error(`聊天对象已变化，${CONTEXT_ACTION_LABELS[command.action]}已失效`));}
      record.context=context;record.chatStatus=null;record.captionAttempt=null;this.configure(record,{contextOnly:true});this.report(record);
    });
    ipcMain.on('free:chat:telegram-arrival',(event,payload)=>{
      const record=this.record(event),settings=this.getSettings();
      if(!record||settings.readOnlyInspection||!record.pageToken||!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).length!==6||Object.keys(payload).some(key=>!['pageToken','configRevision','source','state','reason','revision'].includes(key))||payload.pageToken!==record.pageToken||!Number.isSafeInteger(payload.configRevision)||payload.configRevision<1||payload.configRevision!==record.chatConfigRevision||payload.source!=='telegram-native')return;
      const account=this.getAccount(record.id);
      if(account.isOff||!['telegram-k','telegram-z'].includes(account.platform))return;
      try{const url=new URL(event.senderFrame.url);if(url.origin!=='https://web.telegram.org'||!(account.platform==='telegram-k'?/^\/k(?:\/|$)/:/^\/(?:a|z)(?:\/|$)/).test(url.pathname))return;}catch{return;}
      if(!['ready','waiting','unavailable'].includes(payload.state)||!['','inspection-paused','origin-unconfirmed','event-contract-unavailable','sync-pending','login-required','native-metadata-unavailable','module-loading','reader-loading','reader-unavailable','native-initializing','module-not-declared','module-load-failed','context-contract-unavailable'].includes(payload.reason)||payload.state==='ready'&&payload.reason!==''||!Number.isSafeInteger(payload.revision)||payload.revision<0||payload.revision<(record.telegramUnreadRevision||0))return;
      const changed=payload.revision!==(record.telegramUnreadRevision||0);
      record.telegramUnreadRevision=payload.revision;
      const snapshot={state:payload.state,reason:payload.reason};
      if(JSON.stringify(record.telegramActivity)!==JSON.stringify(snapshot)){record.telegramActivity=snapshot;this.report(record);}
      if(changed)this.onUnreadRefresh(record);
    });
    for(const [channel,blocked]of [['free:chat:status-blocked',true],['free:chat:status-attempt',false]])ipcMain.on(channel,(event,payload)=>{
      const record=this.record(event);
      if(!record||this.getSettings().readOnlyInspection||this.getSelectedId()!==record.id||!record.pageToken||!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).length!==(blocked?3:2)||Object.keys(payload).some(key=>!['pageToken','configRevision',...(blocked?['code']:[])].includes(key))||payload.pageToken!==record.pageToken||!Number.isSafeInteger(payload.configRevision)||payload.configRevision<1||payload.configRevision!==record.chatConfigRevision)return;
      const account=this.getAccount(record.id);
      if(account.isOff||!['whatsapp','whatsapp-pure'].includes(account.platform))return;
      try{if(new URL(event.senderFrame.url).origin!=='https://web.whatsapp.com')return;}catch{return;}
      if(blocked&&!['chinese-prohibited','status-context-unavailable'].includes(payload.code))return;
      this.send(blocked?{stage:'status-blocked',accountId:record.id,code:payload.code,error:payload.code==='chinese-prohibited'?'动态附言含汉字，已阻止发布；请修改文字或关闭账号的“禁止发中文”。':'动态发布状态尚未确认，未提交；请重新选择图片后重试。'}:{stage:'status-attempt',accountId:record.id});
    });
    ipcMain.on('free:chat:unread',(event,payload)=>{
      const record=this.record(event);
      const settings=this.getSettings();
      if(!record||settings.readOnlyInspection&&!settings.metadataInspection||!record.pageToken||!payload||typeof payload!=='object'||Array.isArray(payload)||payload.pageToken!==record.pageToken)return;
      const account=this.getAccount(record.id);
      const wa=['whatsapp','whatsapp-pure'].includes(account.platform),telegram=['telegram-k','telegram-z'].includes(account.platform),source=wa?'whatsapp-native':telegram?'telegram-native':null;
      if(account.isOff||!source||payload.source!==source)return;
      try{const url=new URL(event.senderFrame.url);if(wa?url.origin!=='https://web.whatsapp.com':url.origin!=='https://web.telegram.org'||!(account.platform==='telegram-k'?/^\/k(?:\/|$)/:/^\/(?:a|z)(?:\/|$)/).test(url.pathname))return;}catch{return;}
      let snapshot;
      if(payload.state==='ready'&&Object.keys(payload).every(key=>['pageToken','source','state','count'].includes(key))&&Number.isSafeInteger(payload.count)&&payload.count>=0&&payload.count<=1000000000)snapshot={source,state:'ready',count:payload.count};
      else if(payload.state==='unavailable'&&Object.keys(payload).every(key=>['pageToken','source','state','reason'].includes(key))&&['origin-unconfirmed','module-unavailable','models-unconfirmed','inspection-paused'].includes(payload.reason))snapshot={source,state:'unavailable',reason:payload.reason};
      else return;
      if(JSON.stringify(record.unreadSnapshot)===JSON.stringify(snapshot))return;
      record.unreadSnapshot=snapshot;this.onUnread(record,snapshot);
    });
    ipcMain.on('free:chat:page-state',(event,payload)=>{
      const record=this.record(event);
      const settings=this.getSettings();
      if(!record||settings.readOnlyInspection&&!settings.metadataInspection||!record.pageToken||!payload||typeof payload!=='object'||Array.isArray(payload)||payload.pageToken!==record.pageToken||Object.keys(payload).some(key=>!['pageToken','pageReady','pageReadySource','connection'].includes(key))||typeof payload.pageReady!=='boolean')return;
      const connection=payload.connection,account=this.getAccount(record.id);
      if(!connection||typeof connection!=='object'||Array.isArray(connection)||Object.keys(connection).some(key=>!['state','source'].includes(key)))return;
      const pairing=['pairing-observed','login-required'].includes(connection.state);
      if(pairing){
        if(payload.pageReady||payload.pageReadySource||connection.source!=='platform-ui'||!['whatsapp','whatsapp-pure'].includes(account.platform))return;
      }else if(!['unknown','offline'].includes(connection.state)||connection.source!=='browser-network')return;
      if(payload.pageReadySource==='application-ui'||connection.source==='platform-ui'){try{if(new URL(event.senderFrame.url).origin!=='https://web.whatsapp.com')return;}catch{return;}}
      if(payload.pageReadySource==='local-demo'&&!event.senderFrame.url.startsWith('file:'))return;
      const source=payload.pageReadySource;
      if(!['','application-ui','chat-adapter','local-demo'].includes(source)||payload.pageReady&&!source)return;
      if(source==='application-ui'&&!['whatsapp','whatsapp-pure'].includes(account.platform)||source==='local-demo'&&account.platform!=='demo')return;
      const next={pageReady:payload.pageReady,pageReadySource:source,connection:{state:connection.state,source:connection.source}};
      if(JSON.stringify(record.pageState)===JSON.stringify(next))return;
      record.pageState=next;this.report(record);
    });
    ipcMain.on('free:chat:status',(event,payload)=>{
      const record=this.record(event);if (!record||!payload||typeof payload!=='object'||payload.conversationId!==(record.context?.conversationId??'')||payload.conversationKey!==(record.context?.conversationKey??'')||payload.conversationType!==(record.context?.conversationType??'unknown')) return;
      const count=value=>Number.isFinite(value)?Math.max(0,Math.min(100000,Math.round(value))):0;
      record.chatStatus={...record.context,supported:payload.supported===true,adapter:String(payload.adapter??'').slice(0,80),canRead:payload.canRead===true,canCompose:payload.canCompose===true,reason:String(payload.reason||record.context?.reason||'').slice(0,400),translatedCount:count(payload.translatedCount),pendingCount:count(payload.pendingCount)};
      this.report(record);
    });
    ipcMain.handle('free:chat:translate',(event,payload)=>{
      const record=this.record(event);if (!record) throw new Error('无权访问聊天翻译接口');
      if(payload?.sourceConversationId!==undefined||payload?.sourceKind!==undefined){try{if(new URL(event.senderFrame.url).origin!=='https://web.whatsapp.com')throw new Error();}catch{throw new Error('消息来源页面未确认');}}
      return this.incoming(record,payload);
    });
    ipcMain.handle('free:chat:caption',async(event,payload)=>{
      const record=this.record(event);if(!record)throw new Error('无权访问附件附言翻译');
      try{const url=new URL(event.senderFrame.url),platform=this.getAccount(record.id).platform,tg=['telegram-k','telegram-z'].includes(platform);if(tg?url.origin!=='https://web.telegram.org'||!(platform==='telegram-k'?/^\/k(?:\/|$)/:/^\/(?:a|z)(?:\/|$)/).test(url.pathname):url.origin!=='https://web.whatsapp.com')throw new Error();}catch{throw new Error('附件所属网页未确认');}
      this.send({stage:'translating',accountId:record.id});
      try{return await this.caption(record,payload);}
      catch(error){this.send({stage:'blocked',accountId:record.id,code:'caption-failed',error:error.message});throw error;}
    });
    ipcMain.on('free:chat:cancel-ephemeral',(event,payload)=>{
      const record=this.record(event);
      if(record?.pageToken && record.pageToken===payload?.pageToken) {
        record.ephemeralTranslations?.get(payload.ephemeralRequestId)?.abort(new Error('限时消息已离开，已取消翻译'));
      }
    });
    ipcMain.on('free:chat:caption-cancel',(event,payload)=>{
      const record=this.record(event),request=record&&this.captionRequests.get(record);
      if(!record||!request||!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).some(key=>!['pageToken','requestId'].includes(key))||payload.pageToken!==record.pageToken||payload.requestId!==request.id)return;
      request.controller.abort(new Error('附件或附言已变化，翻译已取消'));
    });
    ipcMain.handle('free:chat:insert-text',(event,payload)=>this.insertText(event,payload));
    ipcMain.handle('free:chat:smart-reply',async(event,payload)=>{
      const record=this.localCapability(event,payload,['replyId']);
      if(typeof payload.replyId!=='string'||!/^[-\w]{8,100}$/.test(payload.replyId))throw new Error('智能回复消息锚点无效');
      this.contextPolicy(record,payload);
      let result;
      try{result=await this.onSmartReply({accountId:record.id,conversationKey:record.context.conversationKey,replyId:payload.replyId});}
      catch(error){throw smartReplyError(error);}
      return {generated:result?.generated===true||result?.filled===true,filled:result?.filled===true,reason:result?.filled===true?'':smartReplyError({code:result?.code}).message};
    });
    ipcMain.handle('free:chat:scene-position',async(event,payload)=>{
      const record=this.localCapability(event,payload,['position']);
      const position=payload.position;
      if(!position||typeof position!=='object'||Array.isArray(position)||Object.keys(position).length!==2||!['sceneLeft','sceneBottom'].every(key=>Object.hasOwn(position,key)&&typeof position[key]==='string'&&/^-?(?:0|[1-9]\d{0,5})(?:\.\d{1,4})?px$/.test(position[key])&&Math.abs(Number(position[key].slice(0,-2)))<=100000))throw new Error('情感控件位置无效');
      await this.onScenePosition({accountId:record.id,position:{sceneLeft:position.sceneLeft,sceneBottom:position.sceneBottom}});
      return {ok:true};
    });
    ipcMain.on('free:chat:prepare-send',(event,payload)=>{
      const record=this.record(event);if (!record) return;
      const revision=record.chatRevision;
      this.prepare(record,payload).catch(()=>{
        if(this.valid(record,revision))this.blocked(record,'preparation-failed');
      });
    });
    ipcMain.handle('free:chat:commit-staged',(event,payload)=>{
      const record=this.record(event);
      if(this.getSettings().readOnlyInspection)throw new Error('只读结构检查期间不提交消息');
      if(!record||!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).some(key=>!['pageToken','draftId','conversationKey','text'].includes(key))||payload.pageToken!==record.pageToken||payload.conversationKey!==record.context?.conversationKey)throw new Error('两步草稿的页面或对象已变化');
      const request=[...this.pending.values()].find(value=>value.record===record&&value.draftId===payload.draftId&&value.conversationKey===payload.conversationKey);
      if(!request||request.stage!=='ready'||!(request.stagedNative||request.inputMode==='auxiliary'&&this.doubleInputEnabled(record)))throw new Error('两步译文尚未就绪或已失效，请重新翻译');
      if(!request.stagedNative&&payload.text!==undefined)throw new Error('辅助原文变化后请重新翻译');
      return this.confirm({requestId:request.id,action:'send',...(request.stagedNative?{text:this.input(payload.text,'已编辑译文')}:{})});
    });
    ipcMain.on('free:chat:caption-adapter-state',(event,payload)=>{
      const record=this.record(event);
      if(!record||this.getSettings().readOnlyInspection||this.getSelectedId()!==record.id||!record.pageToken||!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).length!==5||Object.keys(payload).some(key=>!['pageToken','configRevision','conversationKey','phase','state'].includes(key))||payload.pageToken!==record.pageToken||!Number.isSafeInteger(payload.configRevision)||payload.configRevision<1||payload.configRevision!==record.chatConfigRevision||payload.conversationKey!==(record.context?.conversationKey??'')||!Object.hasOwn(CAPTION_ADAPTER_PHASES,payload.phase)||!['failed','ready'].includes(payload.state))return;
      const account=this.getAccount(record.id);
      if(account.isOff||!nativeStagedPlatform(account.platform))return;
      try{const url=new URL(event.senderFrame.url);if(account.platform.startsWith('whatsapp')?url.origin!=='https://web.whatsapp.com':url.origin!=='https://web.telegram.org'||!(account.platform==='telegram-k'?/^\/k(?:\/|$)/:/^\/(?:a|z)(?:\/|$)/).test(url.pathname))return;}catch{return;}
      const scope={accountId:record.id,conversationId:record.context?.conversationId??'',conversationKey:payload.conversationKey,code:'caption-adapter-'+payload.phase};
      this.send(payload.state==='ready'?{...scope,stage:'caption-adapter-ready'}:{...scope,stage:'blocked',error:`附件附言接入异常（${CAPTION_ADAPTER_PHASES[payload.phase]}）；请重新打开预览后重试，先核对已发送记录，勿重复提交。`});
    });
    ipcMain.on('free:chat:caption-attempt',(event,payload)=>{
      const record=this.record(event);
      if(!record||this.getSelectedId()!==record.id||!record.pageToken||!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).some(key=>!['pageToken','conversationId','conversationKey','attemptId'].includes(key))||payload.pageToken!==record.pageToken||typeof payload.attemptId!=='string'||!/^[-\w]{8,100}$/.test(payload.attemptId)||!record.context?.conversationKey||payload.conversationId!==record.context.conversationId||payload.conversationKey!==record.context.conversationKey)return;
      if(record.captionAttempt?.id===payload.attemptId)return;
      record.captionAttempt={id:payload.attemptId,pageToken:record.pageToken,conversationId:payload.conversationId,conversationKey:payload.conversationKey};
      this.send({stage:'caption-attempt',accountId:record.id,conversationId:payload.conversationId,conversationKey:payload.conversationKey,attemptId:payload.attemptId});
    });
    ipcMain.on('free:chat:blocked-send',(event,payload)=>{
      const record=this.record(event);
      if(!record||!record.pageToken||payload?.pageToken!==record.pageToken||typeof payload.code!=='string'||payload.code==='preparation-failed'||!Object.hasOwn(BLOCKED_SEND_MESSAGES,payload.code))return;
      if(payload.conversationId!==(record.context?.conversationId??'')||payload.conversationKey!==(record.context?.conversationKey??''))return;
      if(CAPTION_ATTEMPT_ERRORS.has(payload.code)){
        const attempt=record.captionAttempt;
        if(!attempt||typeof payload.attemptId!=='string'||payload.attemptId!==attempt.id||attempt.pageToken!==record.pageToken||attempt.conversationId!==payload.conversationId||attempt.conversationKey!==payload.conversationKey)return;
        if(payload.reason!==undefined&&(typeof payload.reason!=='string'||!Object.hasOwn(CAPTION_FAILURE_REASONS,payload.reason)))return;
        this.blocked(record,payload.code,{attemptId:attempt.id,conversationId:attempt.conversationId,conversationKey:attempt.conversationKey,...(payload.reason===undefined?{}:{reason:payload.reason})});
      }else this.blocked(record,payload.code,{conversationId:payload.conversationId,conversationKey:payload.conversationKey});
    });
    ipcMain.on('free:chat:draft-invalidated',(event,payload)=>{
      const record=this.record(event);if (!record) return;
      for (const request of this.pending.values()) if (request.accountId===record.id&&request.draftId===payload?.draftId) this.cancel(request,String(payload.reason??'草稿或会话已变化').slice(0,300)).catch(()=>{});
    });
    ipcMain.on('free:chat:command-result',(event,payload)=>{
      const record=this.record(event),command=this.commands.get(payload?.commandId);
      if (!record||!command||command.accountId!==record.id) return;
      this.commands.delete(payload.commandId);clearTimeout(command.timer);
      if(PAGE_CONTEXT_ACTIONS.has(command.action)&&(!command.pageToken||payload.pageToken!==command.pageToken||record.pageToken!==command.pageToken||!this.valid(record,command.revision))){command.reject(new Error(`${CONTEXT_ACTION_LABELS[command.action]}的目标页面已变化，未确认完成`));return;}
      if (payload.ok===true) {
        const result={ok:true};
        if(command.action==='get-context') {
          if(!Array.isArray(payload.messages)||payload.messages.length>10||!['both-sides','incoming-only'].includes(payload.scope)||payload.messages.some(message=>!message||!['self','other'].includes(message.sender)||typeof message.text!=='string'||!message.text.trim()||message.text.length>MAX_REPLY_CONTEXT_CHARS||payload.scope==='incoming-only'&&message.sender!=='other')) {command.reject(smartReplyError({code:'SMART_REPLY_CONTEXT_INVALID'}));return;}
          try{if(payload.messages.length)formatReplyContext(payload.messages);}catch(error){command.reject(error);return;}
          result.messages=payload.messages.map(({sender,text})=>({sender,text}));
          result.scope=payload.scope;
          result.scopeReason=String(payload.scopeReason??'').slice(0,300);
          if(command.replyId){
            if(payload.replyId!==command.replyId||!['正常','幽默','快乐','兴奋','激动','自豪','感激','悲伤','沮丧','愤怒','失望'].includes(payload.emotion)||payload.scope!=='both-sides'){command.reject(new Error('逐消息智能回复上下文无效'));return;}
            result.contextText=result.messages.map(message=>(message.sender==='self'?'X：':'Y：')+message.text.trim()).join('\n');result.emotion=payload.emotion;
          }
        }
        if(command.action==='get-diagnostics') {
          try {result.diagnostics=normalizeGuestDiagnostics(payload.diagnostics);}catch(error){command.reject(error);return;}
        }
        command.resolve(result);
      }else {
        const error=command.action==='get-context'?smartReplyError({code:['SMART_REPLY_CONTEXT_LIMIT','SMART_REPLY_CONTEXT_INVALID'].includes(payload.errorCode)?payload.errorCode:'SMART_REPLY_CONTEXT_UNAVAILABLE'}):new Error(String(payload.error??'网页拒绝执行发送操作').slice(0,500));error.submitted=payload.submitted===true;
        command.reject(error);
      }
    });
  }
  record(event) {
    for (const record of this.views.values()) if (!record.view.webContents.isDestroyed()&&record.view.webContents===event.sender&&event.senderFrame===event.sender.mainFrame) return record;
    return null;
  }
  localCapability(event,payload,fields) {
    if(this.getSettings().readOnlyInspection)throw new Error('只读结构检查期间不执行本地网页工具');
    const record=this.record(event);
    if(!record||!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).some(key=>!['pageToken','configRevision','conversationId','conversationKey',...fields].includes(key))||this.getSelectedId()!==record.id||!record.pageToken||payload.pageToken!==record.pageToken||!Number.isSafeInteger(payload.configRevision)||payload.configRevision<1||payload.configRevision!==record.chatConfigRevision||payload.conversationId!==(record.context?.conversationId??'')||payload.conversationKey!==(record.context?.conversationKey??''))throw new Error('当前网页、账号或会话已变化，请重新操作');
    return record;
  }
  async insertText(event,payload) {
    if(this.getSettings().readOnlyInspection)throw new Error('只读结构检查期间不修改草稿');
    const record=this.record(event);
    if(!record||!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).some(key=>!['commandId','pageToken','conversationKey','text'].includes(key)))throw new Error('无权执行聊天编辑');
    const command=this.commands.get(payload.commandId);
    const active=()=>this.record(event)===record&&this.commands.get(payload.commandId)===command&&command?.accountId===record.id&&this.getSelectedId()===record.id&&!!record.pageToken&&payload.pageToken===record.pageToken&&command.pageToken===record.pageToken&&!!command.conversationKey&&payload.conversationKey===command.conversationKey&&record.context?.conversationKey===command.conversationKey&&this.valid(record,command.revision)&&(record.contextRevision??0)===command.contextRevision;
    if(!command||!['send','fill','stage','fill-draft','fill-smart-reply','cancel'].includes(command.action)||!active())throw new Error('聊天编辑命令、页面或对象已失效');
    if(typeof payload.text!=='string'||payload.text.length>12000)throw new Error('聊天编辑文本必须为0–12000字');
    if(command.insertBusy)throw new Error('此聊天编辑命令正在执行，请勿并发写入');
    if(this.nativeEditing.has(record))throw new Error('当前账号的原生编辑尚未完成，不允许其他命令并发写入');
    const attempts=command.insertAttempts??0;
    if(attempts>=2)throw new Error('此聊天编辑命令的写入次数已用完');
    if(attempts===0&&(['send','fill','stage','fill-smart-reply'].includes(command.action)&&payload.text!==command.text||command.action==='fill-draft'&&!payload.text.endsWith(command.text)))throw new Error('聊天编辑文本与已批准命令不符');
    if(typeof record.view.webContents.insertText!=='function')throw new Error('当前运行时不支持原生聊天编辑');
    // The guest can restore its pre-edit website snapshot, which can differ from
    // an auxiliary source draft. Restoration is bounded to this active command;
    // no independent editing or sending capability is exposed to the page.
    command.insertAttempts=attempts+1;command.insertBusy=true;this.nativeEditing.add(record);
    try {
      await record.view.webContents.insertText(payload.text);
      if(!active())throw new Error('聊天编辑完成前页面、对象或命令已变化，请检查草稿');
      return {ok:true};
    } finally {command.insertBusy=false;this.nativeEditing.delete(record);}
  }
  blocked(record,code,scope) {
    if(this.getSelectedId()!==record.id||this.views.get(record.id)!==record||record.view.webContents.isDestroyed()||!Object.hasOwn(BLOCKED_SEND_MESSAGES,code))return;
    const reason=scope?.reason&&CAPTION_FAILURE_REASONS[scope.reason];
    const error=reason?(code==='caption-prepare-failed'?`附件附言处理未完成：${reason}；未发送，原附件和附言已保留。`:code==='caption-native-not-submitted'?`附件未提交：${reason}；请核对后重新选择附件再发送。`:`原生附件发送失败或结果未明：${reason}；请核对聊天记录，不要直接重复发送。`):BLOCKED_SEND_MESSAGES[code];
    this.send({stage:'blocked',accountId:record.id,code,error,...scope});
  }
  serviceReady(record,conversationId=record?.context?.conversationId) {
    const config=this.getService(record?.id,conversationId);
    return config.provider==='google'||['libretranslate','openai','gemini'].includes(config.provider)&&!!config.endpoint&&(config.provider==='libretranslate'||!!config.model);
  }
  doubleInputEnabled(record) { return this.getSettings().doubleInput===true||this.getAccount(record.id).platform==='google-chat'; }
  configure(record,{contextOnly=false}={}) {
    if (record.view.webContents.isDestroyed()) return;
    const account=this.getAccount(record.id);
    record.chatConfigRevision=(record.chatConfigRevision??0)+1;
    const conversationTypes=Object.fromEntries(Object.entries(account.chatSettings??{}).map(([id,value])=>[id,value.kind]));
    record.view.webContents.send('free:chat:config',{pageToken:record.pageToken,platform:account.platform,translation:this.getTranslation(record.id,record.context?.conversationId),accountGroupTranslation:account.translation?.group===true,accountProhibitChinese:account.translation?.prohibitChinese===true,settings:{...this.getSettings(),...this.getVoiceSettings(),doubleInput:this.doubleInputEnabled(record),scenePosition:this.getScenePosition(record.id)},conversationTypes,conversationType:this.effectiveConversationType(record),conversationKey:record.context?.conversationKey??'',serviceReady:this.serviceReady(record),serviceProvider:this.getService(record.id,record.context?.conversationId).provider,customSelectors:account.chatSelectors,configRevision:record.chatConfigRevision,contextOnly});
  }
  update(id) {
    this.cache.clear();
    for (const record of this.views.values()) if (!id||record.id===id) {
      this.translationQueue.cancel(record,'翻译配置已变化，旧翻译已取消');
      this.invalidate(record.id,'翻译配置已更新，请重新确认草稿');
      record.smartReplyController?.abort();
      this.configure(record);
      this.report(record);
    }
  }
  safePromptCacheFile(file) {
    const read=target=>{try{return fs.lstatSync(target);}catch(error){if(error.code==='ENOENT')return null;throw error;}};
    const directory=read(path.dirname(file));
    if(directory&&(!directory.isDirectory()||directory.isSymbolicLink()))throw new Error('提示词缓存目录不是独立目录，未清除任何链接目标');
    for(const target of [file,file+'.tmp']){const stat=read(target);if(stat&&(!stat.isFile()||stat.isSymbolicLink()||stat.nlink>1))throw new Error('提示词缓存含链接或异常文件，未跟随或覆盖');}
  }
  makeCache(file) {
    let cache;cache=new TranslationCache(file,this.cacheWriter,{onState:error=>{
      if(error)this.cacheErrors.set(cache,error);else this.cacheErrors.delete(cache);
      // Namespaces share the visible warning: one recovered file must not
      // dismiss another file's still-unsaved results.
      this.onCacheState(this.cacheErrors.values().next().value??null);
    }});return cache;
  }
  clearCache() {
    if(this.closed||this.cacheClosing)throw new Error('译文缓存已关闭');
    const all=new Map(this.translationCaches);
    if(this.cacheFile){
      const parsed=path.parse(this.cacheFile),directory=parsed.dir||'.',prefix=parsed.name+'.prompt-',fold=value=>process.platform==='win32'?value.toLowerCase():value;
      this.safePromptCacheFile(this.cacheFile);
      if(fs.existsSync(directory))for(const name of fs.readdirSync(directory)){
        if(!fold(name).startsWith(fold(prefix))||!fold(name).endsWith(fold(parsed.ext)))continue;
        const identity=fold(name.slice(prefix.length,parsed.ext?-parsed.ext.length:undefined));if(!/^[a-f0-9]{64}$/.test(identity))continue;
        const file=path.join(directory,name);this.safePromptCacheFile(file);
        if(!all.has(identity)){const cache=this.makeCache(undefined);cache.file=file;all.set(identity,cache);}
      }
    }
    // Preflight all paths before writing any namespace. Only exact owned
    // sidecar names participate; settings and arbitrary sibling files do not.
    for(const cache of all.values())if(cache.file)this.safePromptCacheFile(cache.file);
    this.cache.clear();this.cacheGeneration++;
    this.translationCaches=all;
    const task=Promise.all([...all.values()].map(cache=>cache.clearAsync())).then(()=>undefined);
    this.cacheClearTask=task;task.then(()=>{if(this.cacheClearTask===task)this.cacheClearTask=null;},()=>{});
    return task;
  }
  prepareCaches() {return this.cacheWriter?this.cacheWriter.prepare():Promise.resolve();}
  async flushCaches() {
    const results=await Promise.allSettled([...(this.cacheClearTask?[this.cacheClearTask]:[]),...[...this.translationCaches.values()].map(cache=>cache.flush())]);
    const failed=results.find(result=>result.status==='rejected');if(failed)throw failed.reason;
  }
  closeCaches() {
    this.cacheClosing=true;
    if(!this.cacheCloseTask)this.cacheCloseTask=(async()=>{
      const results=await Promise.allSettled([...(this.cacheClearTask?[this.cacheClearTask]:[]),...[...this.translationCaches.values()].map(cache=>cache.close())]);
      if(this.cacheWriter)results.push(...await Promise.allSettled([this.cacheWriter.close()]));
      const failed=results.find(result=>result.status==='rejected');if(failed)throw failed.reason;
    })();
    return this.cacheCloseTask;
  }
  cacheFor(record,conversationId=record?.context?.conversationId,provider,telegramMessage=false) {
    if(this.cacheClosing)throw new Error('译文缓存已关闭');
    const promptIdentity=this.getCacheIdentity(record.id,conversationId,provider)||'';
    if(promptIdentity!==''&&!/^[a-f0-9]{64}$/.test(promptIdentity))throw new Error('翻译提示词缓存标识无效');
    // Cached results already include output formatting. Legacy namespaces do
    // not identify that setting, so preserve them without reusing their text.
    const identity=createHash('sha256').update(JSON.stringify(['formatted-translation-v1',promptIdentity,this.getSettings().removeEndpoint===true,...(telegramMessage?['telegram-scoped-v1']:[])])).digest('hex');
    if(!this.translationCaches.has(identity)){
      const parsed=this.cacheFile?path.parse(this.cacheFile):null;
      const file=parsed?path.join(parsed.dir,parsed.name+'.prompt-'+identity+parsed.ext):undefined;
      if(file)this.safePromptCacheFile(file);
      this.translationCaches.set(identity,this.makeCache(file));
    }
    return this.translationCaches.get(identity);
  }
  valid(record,revision) {
    return this.views.get(record.id)===record&&!record.view.webContents.isDestroyed()&&record.chatRevision===revision;
  }
  beginNavigation(record) {
    if(this.views.get(record.id)!==record)return;
    const frame=record.view.webContents.mainFrame,previous=this.navigationRecoveries.get(record);
    const pageToken=record.pageToken||(previous?.frame===frame?previous.pageToken:'');
    if(pageToken)this.navigationRecoveries.set(record,{frame,pageToken,challenge:randomUUID(),sent:false});else this.navigationRecoveries.delete(record);
    this.translationQueue.cancel(record,'网页开始跳转，旧翻译已取消');
    this.invalidate(record.id,'网页开始跳转，旧操作已失效');
    this.resetUnread(record);
    record.chatRevision=(record.chatRevision??0)+1;record.contextRevision=(record.contextRevision??0)+1;
    record.pageToken='';record.context=null;record.chatStatus=null;record.pageState=null;record.captionAttempt=null;record.telegramActivity=null;record.telegramUnreadRevision=0;
    for(const [id,command] of this.commands)if(command.accountId===record.id){clearTimeout(command.timer);this.commands.delete(id);command.reject(new Error('网页开始跳转，旧操作已失效'));}
  }
  commitNavigation(record) {this.navigationRecoveries.delete(record);}
  resumeNavigation(record) {
    const recovery=this.navigationRecoveries.get(record),contents=record.view.webContents;
    if(this.closed||this.views.get(record.id)!==record||contents.isDestroyed()||contents.isLoading()||record.pageToken||!recovery||recovery.sent||recovery.frame!==contents.mainFrame)return false;
    recovery.sent=true;
    contents.send('free:chat:resume',{pageToken:recovery.pageToken,challenge:recovery.challenge});
    return true;
  }
  resetUnread(record) {
    if(!record.unreadSnapshot)return;
    const source=record.unreadSnapshot.source;
    record.unreadSnapshot=null;
    this.onUnread(record,{source,state:'unavailable',reason:'page-reloaded'});
  }
  input(value,name='消息') {
    if (typeof value!=='string'||!value.trim()||value.length>12000) throw new Error(`${name}必须为1–12000字`);
    return value;
  }
  setGoogleCooling(active) {
    this.googleCooling=active;
    for(const record of this.views.values()){
      const contents=record.view.webContents;
      if(record.pageToken&&!contents.isDestroyed())contents.send('free:chat:google-cooldown',active);
    }
  }
  translationInput(value,signal) {return Object.defineProperty(value,'signal',{value:signal});}
  signature(record) {return JSON.stringify([record.chatConfigRevision,this.getService(record.id,record.context?.conversationId),this.getTranslation(record.id,record.context?.conversationId),this.getSettings(),record.context]);}
  subjectSignature(record,subject) {return JSON.stringify([subject.nativeSource||subject.starredSource?[record.id,record.pageToken,record.chatRevision,this.getSettings()]:this.signature(record),subject,this.getService(record.id,subject.conversationId),this.getTranslation(record.id,subject.conversationId)]);}
  translationSubject(record,payload) {
    if(payload?.sourceConversationId===undefined){if(payload?.sourceKind!==undefined)throw new Error('消息来源未确认');return {conversationId:record.context?.conversationId,conversationKey:record.context?.conversationKey,conversationType:record.context?.conversationType};}
    const platform=this.getAccount(record.id).platform,id=payload.sourceConversationId;
    const native=payload.sourceKind==='native-message';
    if(!['whatsapp','whatsapp-pure'].includes(platform)||payload.sourceKind!==undefined&&!native||!native&&payload.star!==true||!waConversation(id)||payload.sourceConversationKey!==platform+':'+id||payload.sourceConversationType!==(id.endsWith('@g.us')?'group':id.endsWith('@newsletter')?'channel':'private'))throw new Error('消息来源未确认');
    return {conversationId:id,conversationKey:payload.sourceConversationKey,conversationType:payload.sourceConversationType,...(native?{nativeSource:true}:{starredSource:true})};
  }
  effectiveConversationType(record) {
    const context=record.context,override=this.getAccount(record.id).chatSettings?.[context?.conversationId]?.kind;
    return context?.conversationType==='unknown'&&override&&override!=='unknown'?override:context?.conversationType??'unknown';
  }
  contextPolicy(record,payload) {
    const context=record.context;
    if (!context?.conversationId||!context.conversationKey) throw new Error('请先进入可识别的聊天会话');
    if (payload?.conversationKey!==context.conversationKey||payload.conversationId!==context.conversationId) throw new Error('聊天对象已变化，请重新操作');
    const kind=this.effectiveConversationType(record);
    if (!kind||kind==='unknown') throw new Error('无法确认会话类型，请先明确是私聊还是群聊');
    const translation=this.getTranslation(record.id,context.conversationId);
    if (!translationAccess(translation,kind).groupAllowed) throw Object.assign(new Error('此会话为群组/频道，群组翻译尚未开启'),{code:'GROUP_TRANSLATION_DISABLED'});
    return translation;
  }
  async incoming(record,payload) {
    const revision=record.chatRevision;
    if(this.cacheClearTask && payload?.ephemeral)throw new Error('正在清理译文，临时翻译已取消');
    if(this.cacheClearTask)await this.cacheClearTask;
    if(this.closed)throw new Error('程序已退出，翻译已取消');
    if(!this.valid(record,revision))throw new Error('消息所属页面已变化');
    const settings=this.getSettings();
    if(settings.readOnlyInspection)throw new Error('只读结构检查已暂停翻译');
    const self=payload?.direction==='self',platform=this.getAccount(record.id).platform,wa=['whatsapp','whatsapp-pure'].includes(platform),telegram=['telegram-k','telegram-z'].includes(platform);
    if(payload?.direction!=='incoming'&&(!self||!wa&&!telegram))throw new Error('仅允许已适配消息的展示翻译');
    if((wa||telegram)&&(!record.pageToken||payload.pageToken!==record.pageToken))throw new Error('消息所属页面已变化');
    if(payload?.retry!==undefined&&typeof payload.retry!=='boolean')throw new Error('手动翻译参数无效');
    if(payload?.newArrival!==undefined&&typeof payload.newArrival!=='boolean')throw new Error('新消息标志无效');
    if(payload?.actionSwitchType!==undefined&&!['google','gpt'].includes(payload.actionSwitchType))throw new Error('重译通道无效');
    if(payload?.actionSwitchType&&!payload.retry)throw new Error('切换重译通道须由手动操作触发');
    const subject=this.translationSubject(record,payload);
    const messageSource=subject.starredSource||subject.nativeSource;
    const text=this.input(payload.text).trim();let languages;
    try{languages=messageSource?this.getTranslation(record.id,subject.conversationId):this.contextPolicy(record,payload);}
    catch(error){if(error?.code==='GROUP_TRANSLATION_DISABLED')return {code:-777,manual:'received',text:''};throw error;}
    const from=self?languages.outgoingTo:languages.from,to=languages.to,retry=payload.retry===true;
    const kind=messageSource?subject.conversationType:this.effectiveConversationType(record);
    const ephemeral=payload.ephemeral===true;
    if(payload.ephemeral!==undefined || payload.ephemeralRequestId!==undefined) {
      if(!ephemeral || !(wa||telegram) || kind!=='group' || typeof payload.ephemeralRequestId!=='string' ||
          !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(payload.ephemeralRequestId)) {
        throw new Error('限时群消息翻译请求无效');
      }
    }
    const access=translationAccess(languages,kind);
    if(!access.groupAllowed)return {code:-777,manual:'received',text:''};
    if(retry&&this.getSelectedId()!==record.id)throw new Error('请先切换到这个账号后手动翻译');
    // A disabled effective switch shows only the original message. Old retry
    // clicks must not revive its translation tools, cache display or API work.
    if(!access.incoming)return {code:-777,manual:'received',text:''};
    if(!wa&&!this.serviceReady(record,subject.conversationId))throw new Error('请先配置翻译服务');
    const cacheGeneration=this.cacheGeneration;
    const signature=this.subjectSignature(record,subject);
    const provider=payload.actionSwitchType==='gpt'?'openai':payload.actionSwitchType==='google'?'google':null;
    const displayResult=result=>messageSource?{...result,provider:provider||this.getService(record.id,subject.conversationId).provider}:result;
    const persistentCache=ephemeral?null:this.cacheFor(record,subject.conversationId,provider,telegram);
    // Telegram's former request cache was scoped to the account, peer and
    // service. Preserve those boundaries across remounts/restarts without
    // including transient page/config revisions or stored credentials.
    const service=telegram&&!ephemeral?this.getService(record.id,subject.conversationId):null;
    const cacheText=service?createHash('sha256').update(JSON.stringify([platform,record.id,subject.conversationKey,provider,service.provider,service.endpoint||'',service.model||'',service.prompt||'',text])).digest('hex'):text;
    const age=messageAge(platform,payload,record.historyBoundary);
    const cached=!retry&&(wa||telegram)?persistentCache?.get(from,to,cacheText):undefined;
    const action=incomingAction({access,retry,cached:cached!==undefined,self,starred:payload.star===true,pauseSelf:settings.pauseTransFromSelf!==false,age,history:settings.historyTranslation===true});
    if(action==='cached')return displayResult({text:cached});
    if(action==='manual-self')return {code:-999,manual:'manual',text:''};
    if(action==='manual-history')return {code:-888,manual:'old',text:'',...(wa&&age.unknown?{unknownAge:true}:{})};
    if(!provider&&!this.serviceReady(record,subject.conversationId))throw new Error('请先配置翻译服务');
    if(provider&&typeof this.translateOverride!=='function')throw new Error('当前运行时尚未接通所选重译服务');
    const priority=incomingPriority(retry,age,payload.newArrival);
    const runTranslation=externalSignal=>this.translationQueue.run(record,'incoming',signal=>{
      if(!this.valid(record,revision)||signature!==this.subjectSignature(record,subject)||this.getSettings().readOnlyInspection)throw new Error('页面或翻译配置已变化，已取消旧翻译');
      const input=this.translationInput({text,from,to},signal);
      Object.defineProperty(input,'googlePriority',{value:()=>{
        if(priority==='new'&&this.getSelectedId()===record.id&&record.context?.conversationId===subject.conversationId&&record.context?.conversationKey===subject.conversationKey)return 0;
        return priority==='manual'?1:priority==='new'?2:3;
      }});
      return provider?this.translateOverride(input,record,provider,subject):this.translate(input,record,subject);
    },{priority,signal:externalSignal});
    const checkedDisplay=result=>{
      if(this.closed||this.cacheClosing||this.cacheGeneration!==cacheGeneration||!this.valid(record,revision)||signature!==this.subjectSignature(record,subject)||this.getSettings().readOnlyInspection)throw new Error('页面、翻译配置、缓存或显式重译已变化，已丢弃旧译文');
      if(!result||typeof result.text!=='string'||!result.text.trim()||result.text.length>100000)throw new Error('翻译服务未返回有效文本');
      return displayResult(result);
    };
    if(ephemeral){
      const pending=record.ephemeralTranslations??=new Map();
      const id=payload.ephemeralRequestId;
      if(pending.has(id))throw new Error('限时群消息翻译请求重复');
      const controller=new AbortController();
      pending.set(id,controller);
      try {
        const result=await runTranslation(controller.signal);
        controller.signal.throwIfAborted();
        return checkedDisplay(result);
      } finally { pending.delete(id); }
    }
    record.translationQueueToken??=randomUUID();
    const keyParts=[record.id,record.translationQueueToken,revision,signature,cacheGeneration,from,to,text,provider],key=JSON.stringify([...keyParts,retry]),automaticKey=JSON.stringify([...keyParts,false]);
    if(!retry&&this.cache.has(key))return this.cache.get(key);
    if (this.inflight.has(key)) return this.inflight.get(key);
    const promise=runTranslation().then(result=>{
      if(this.supersededIncoming.has(promise))throw new Error('页面、翻译配置、缓存或显式重译已变化，已丢弃旧译文');
      const displayed=checkedDisplay(result);
      // Once an explicit retry succeeds, a later old HTTP result must not
      // overwrite either the displayed result or the buffered cache.
      if(retry&&!provider){const old=this.inflight.get(automaticKey);if(old&&old!==promise)this.supersededIncoming.add(old);}
      persistentCache.remember(from,to,cacheText,result.text);
      if(retry&&!provider)this.cache.set(automaticKey,displayed);
      this.cache.set(key,displayed);while(this.cache.size>500)this.cache.delete(this.cache.keys().next().value);
      return displayed;
    }).finally(()=>{if(this.inflight.get(key)===promise)this.inflight.delete(key);});
    this.inflight.set(key,promise);return promise;
  }
  async caption(record,payload) {
    const account=this.getAccount(record.id),platform=account.platform;
    if(this.closed||this.getSettings().readOnlyInspection||this.getSelectedId()!==record.id||account.isOff)throw new Error('附件附言翻译当前不可用');
    if(!['whatsapp','whatsapp-pure','telegram-k','telegram-z'].includes(platform)||!payload||typeof payload!=='object'||Array.isArray(payload)||Object.keys(payload).some(key=>!['pageToken','configRevision','requestId','conversationId','conversationKey','conversationType','text'].includes(key))||payload.pageToken!==record.pageToken||!record.pageToken||payload.configRevision!==record.chatConfigRevision||typeof payload.requestId!=='string'||!/^[-\w]{8,100}$/.test(payload.requestId))throw new Error('附件页面或配置已变化');
    const id=payload.conversationId,kind=payload.conversationType;
    const telegram=['telegram-k','telegram-z'].includes(platform);
    if(telegram?!/^-?[1-9]\d{0,19}$/.test(id||''):!waConversation(id))throw new Error('附件目标未可靠识别');
    // TG's signed peer id does not distinguish groups from channels. Use the
    // current native metadata supplied by the independent context reader.
    const expectedKind=telegram?(record.context?.conversationId===id?record.context.conversationType:'unknown'):id.endsWith('@g.us')?'group':id.endsWith('@newsletter')?'channel':'private';
    if(!['private','group','channel'].includes(expectedKind))throw new Error('附件目标未可靠识别');
    if(payload.conversationKey!==platform+':'+id||kind!==expectedKind||record.context?.conversationId&&record.context.conversationId!==id)throw new Error('附件目标与当前会话不符');
    if(typeof payload.text!=='string'||payload.text.length>12000)throw new Error('附件附言超过12000字符或格式无效');
    const subject={conversationId:id,conversationKey:payload.conversationKey,conversationType:kind},languages=this.getTranslation(record.id,id),original=payload.text;
    if(!translationAccess(languages,kind).outgoing){if(prohibitsChinese(languages,original))throw new Error('附言含汉字，已阻止附件发送；关闭翻译不会绕过禁止发中文');return {text:original,translated:false,skipped:true};}
    if(skipOutgoingTranslation(original)){
      if(prohibitsChinese(languages,original))throw new Error('附言含汉字，已阻止附件发送；跳过翻译不会绕过禁止发中文');
      return {text:original,translated:false,skipped:true};
    }
    if(this.captionRequests.has(record))throw new Error('附件附言正在翻译，请勿重复提交');
    const revision=record.chatRevision,configRevision=record.chatConfigRevision,cacheGeneration=this.cacheGeneration,signature=this.subjectSignature(record,subject);
    const active=()=>!this.closed&&!this.cacheClosing&&!this.getSettings().readOnlyInspection&&this.cacheGeneration===cacheGeneration&&this.getSelectedId()===record.id&&this.valid(record,revision)&&record.chatConfigRevision===configRevision&&this.subjectSignature(record,subject)===signature;
    const request={id:payload.requestId,controller:new AbortController()};this.captionRequests.set(record,request);
    try{
      let result;
      if(/^zh/i.test(languages.to)&&!/\p{Script=Han}/u.test(original))result={text:normalizeChineseSymbols(original)};
      else{
        if(!this.serviceReady(record,id))throw new Error('请先配置翻译服务');
        result=await this.translationQueue.run(record,'outgoing',signal=>{if(!active()||request.controller.signal.aborted)throw new Error('附件页面或配置已变化');return this.translate(this.translationInput({text:original,from:languages.to,to:languages.outgoingTo},signal),record,subject);},{signal:request.controller.signal});
      }
      if(!active()||request.controller.signal.aborted)throw new Error('附件页面、账号或配置已变化，未继续发送');
      if(!result||typeof result.text!=='string'||!result.text.trim()||result.text.length>12000)throw new Error('翻译服务未返回有效附言');
      if(prohibitsChinese(languages,result.text))throw new Error('译文仍含汉字，已阻止附件发送');
      await this.cacheFor(record,id).setAsync(languages.outgoingTo,languages.to,result.text.trim(),original.trim(),()=>active()&&!request.controller.signal.aborted);
      if(!active()||request.controller.signal.aborted)throw new Error('附件页面、账号或配置已变化，未继续发送');
      return {text:result.text,translated:true};
    }catch(error){throw new Error(`附件附言翻译未完成，原附件与附言已保留，未继续发送：${error.message}`);}
    finally{if(this.captionRequests.get(record)===request)this.captionRequests.delete(record);}
  }
  envelope(request,stage,extra={}) {
    return {requestId:request.id,accountId:request.accountId,accountName:request.accountName,original:request.original,from:request.from,to:request.to,inputMode:request.inputMode||'native',automatic:request.automatic===true,...(request.stagedNative?{stagedNative:true}:{}),...(request.translationRule?{translationRule:request.translationRule}:{}),stage,...extra};
  }
  async prepare(record,payload) {
    if(this.closed)throw new Error('程序已退出，翻译已取消');
    if(this.getSettings().readOnlyInspection)throw new Error('只读结构检查期间不准备或提交消息');
    if (this.getSelectedId()!==record.id) throw new Error('请先切换到这个账号');
    const account=this.getAccount(record.id);
    if(payload?.inputMode!==undefined&&!['native','auxiliary'].includes(payload.inputMode))throw new Error('输入模式无效');
    const {auxiliary,stagedNative,automatic}=sendMode(account.platform,payload?.inputMode,this.getSettings().confirmSend);
    if(auxiliary&&(!this.doubleInputEnabled(record)||payload.pageToken!==record.pageToken))throw new Error('双输入模式未开启或页面已变化');
    if(stagedNative&&(!record.pageToken||payload.pageToken!==record.pageToken))throw new Error('原生草稿页面已变化，请重新翻译');
    const translation=this.contextPolicy(record,payload);
    if (!translation.outgoing) throw new Error('此账号已关闭发送翻译');
    const original=this.input(payload?.text,'草稿');
    if(stagedNative&&!/\p{Script=Han}/u.test(original))throw new Error('原生非中文草稿应直接由网页发送，不调用发送翻译');
    const emotion=payload?.emotion??'正常';if(!['正常','幽默','快乐','兴奋','激动','自豪','感激','悲伤','沮丧','愤怒','失望'].includes(emotion))throw new Error('翻译情感无效');
    if (typeof payload.draftId!=='string'||!payload.draftId||payload.draftId.length>160||typeof payload.conversationKey!=='string'||payload.conversationKey.length>2000) throw new Error('草稿标识无效');
    this.invalidate(record.id,'新的草稿已替换上一次发送确认');
    const request={id:randomUUID(),accountId:record.id,accountName:account.name,draftId:payload.draftId,conversationKey:payload.conversationKey,conversationId:payload.conversationId,original,from:translation.to,to:translation.outgoingTo,emotion,inputMode:auxiliary?'auxiliary':'native',stagedNative,automatic,revision:record.chatRevision,record,stage:'translating',text:'',busy:false,created:Date.now(),controller:new AbortController()};
    if(/^zh/i.test(request.from)&&!/\p{Script=Han}/u.test(original))request.translationRule='source-zh-no-han';
    if(!stagedNative&&account.platform==='telegram-k'&&skipOutgoingTranslation(original))request.translationRule='skip-text';
    this.pending.set(request.id,request);this.send(this.envelope(request,'translating'));
    const cacheGeneration=this.cacheGeneration;
    const configRevision=record.chatConfigRevision;
    const signature=this.signature(record);
    const active=()=>!this.closed&&!this.cacheClosing&&!this.getSettings().readOnlyInspection&&this.cacheGeneration===cacheGeneration&&this.getSelectedId()===record.id&&this.pending.get(request.id)===request&&this.valid(record,request.revision)&&record.chatConfigRevision===configRevision&&this.signature(record)===signature&&!request.controller.signal.aborted;
    try {
      let result;
      if(request.translationRule==='skip-text')result={text:original};
      else if(request.translationRule==='source-zh-no-han') {
        result={text:normalizeChineseSymbols(original)};
      }else {
        if (!this.serviceReady(record)) throw new Error('请先在设置中选择翻译服务；原文尚未发送');
        result=await this.translationQueue.run(record,'outgoing',signal=>{
          if(!this.pending.has(request.id)||!this.valid(record,request.revision))throw new Error('草稿或页面已变化，旧翻译已取消');
          return this.translate(this.translationInput({text:original,from:request.from,to:request.to,...(emotion==='正常'?{}:{emotion})},signal),record);
        },{signal:request.controller.signal});
      }
      if(!active())throw new Error('页面、配置或译文缓存已变化，原草稿已保留');
      if(!result||typeof result.text!=='string'||!result.text.trim()||result.text.length>100000)throw new Error('翻译服务未返回有效文本');
      // The platform has not created a message yet. Only persist a reverse translation
      // for a supported group when its native chat settings confirmed expiry is off.
      const groupDraft=['whatsapp','whatsapp-pure','telegram-k','telegram-z'].includes(account.platform)&&this.effectiveConversationType(record)==='group';
      if(!groupDraft||payload.groupExpiryDisabled===true) {
        await this.cacheFor(record,request.conversationId).setAsync(request.to,request.from,result.text.trim(),original.trim(),active);
      }
      if(!active())throw new Error('页面、配置或译文缓存已变化，原草稿已保留');
      request.stage='ready';request.text=result.text;
      if (auxiliary||stagedNative) {request.stage='staging';await this.command(request,'stage',request.text);if(this.pending.get(request.id)===request){request.stage='ready';this.send(this.envelope(request,'ready',{text:request.text}));}}
      else if (request.automatic) {await this.confirm({requestId:request.id,action:'send'});this.send(this.envelope(request,'sent'));}
      else this.send(this.envelope(request,'ready',{text:request.text}));
    } catch(error) {
      if (!this.pending.has(request.id)) return;
      request.stage='error';this.send(this.envelope(request,'error',{error:error.message}));
      if((auxiliary||stagedNative)&&this.valid(record,request.revision))record.view.webContents.send('free:chat:staged-status',{pageToken:record.pageToken,draftId:request.draftId,state:'error',error:'翻译未完成，原文已保留，请重试'});
      if(request.automatic)await this.cancel(request,'提交未完成，请检查原草稿').catch(()=>{});
    }
  }
  async contextCommand(id,action,text='',expectedKey,options={}) {
    if(!Object.hasOwn(CONTEXT_ACTION_LABELS,action))throw new Error('未知聊天操作');
    const label=CONTEXT_ACTION_LABELS[action],pageScoped=PAGE_CONTEXT_ACTIONS.has(action);
    if(this.getSettings().readOnlyInspection&&action!=='get-diagnostics')throw new Error('只读结构检查期间仅允许控件诊断');
    const record=this.views.get(id);
    if (!record||record.view.webContents.isDestroyed()) throw new Error('请先打开账号会话');
    if(pageScoped&&!record.pageToken)throw new Error(`账号网页尚未就绪，无法${label}`);
    if(action==='clear-translations')this.translationQueue.cancel(record,'译文已清除，旧接收翻译已取消','incoming');
    const key=record.context?.conversationKey??'';
    if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(key=>key!=='replyId')||options.replyId!==undefined&&(!['get-context','fill-smart-reply'].includes(action)||typeof options.replyId!=='string'||!/^[-\w]{8,100}$/.test(options.replyId)))throw new Error('智能回复消息锚点无效');
    if(action==='fill-smart-reply'&&!options.replyId)throw new Error('逐消息智能回复缺少锚点');
    if (['fill-draft','fill-smart-reply','get-context'].includes(action)&&(!key||expectedKey&&expectedKey!==key)) throw new Error('请先选择可识别且未变化的聊天对象');
    if (['fill-draft','fill-smart-reply'].includes(action)) this.input(text,'草稿');
    const revision=record.chatRevision,contextRevision=record.contextRevision??0,commandId=randomUUID();
    const result=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.commands.delete(commandId);reject(new Error(`${label}超时，网页尚未确认完成`));},8000);
      this.commands.set(commandId,{accountId:id,action,text,pageToken:record.pageToken,conversationKey:key,revision,contextRevision,...options,resolve,reject,timer});
      try {record.view.webContents.send('free:chat:command',{commandId,action,text,conversationKey:key,pageToken:record.pageToken,...options});}
      catch(error){clearTimeout(timer);this.commands.delete(commandId);reject(error);}
    });
    if(!this.valid(record,revision))throw new Error(`${label}期间网页已变化，请重新操作`);
    if(!pageScoped&&((record.contextRevision??0)!==contextRevision||(record.context?.conversationKey??'')!==key))throw new Error(`${label}期间聊天对象已变化，请重新操作`);
    return result;
  }
  async togglePageTranslations(id) {
    const record=this.views.get(id);
    if(!record||record.view.webContents.isDestroyed()||!record.pageToken)throw new Error('账号网页尚未就绪，无法切换译文显示');
    const pageToken=record.pageToken,revision=record.chatRevision;
    // An explicit later click may recover a failed toggle. Serialize only this
    // page's toggles; translations, sending and navigation never await this lane.
    const task=Promise.resolve(record.translationVisibilityTask).catch(()=>{}).then(async()=>{
      if(!this.valid(record,revision)||record.pageToken!==pageToken)throw new Error('译文显示目标页面已变化，请重新操作');
      const hidden=!record.hideTranslations;
      await this.contextCommand(id,hidden?'hide-translations':'show-translations');
      record.hideTranslations=hidden;
    });
    record.translationVisibilityTask=task;
    try{await task;}finally{if(record.translationVisibilityTask===task)delete record.translationVisibilityTask;}
  }
  async clearPageTranslations() {
    // Clear registered pages independently. Unready/navigating documents have
    // no trustworthy command target; report them without claiming DOM cleanup.
    const pages=[...this.views.values()].filter(record=>!record.view.webContents.isDestroyed()).map(record=>({record,name:this.getAccount(record.id).name}));
    const results=await Promise.allSettled(pages.map(async({record})=>{
      const pageToken=record.pageToken,revision=record.chatRevision;
      if(!pageToken)return false;
      try{await this.contextCommand(record.id,'clear-translations');return true;}
      catch(error){
        // Do not send an old command into the replacement document. During
        // navigation the old DOM may still be visible; its clear is unconfirmed.
        if(this.valid(record,revision)&&record.pageToken===pageToken)throw error;
        return false;
      }
    }));
    const failed=pages.filter((_record,index)=>results[index].status==='rejected');
    if(failed.length){
      const names=failed.slice(0,3).map(page=>page.name).join('、');
      throw new Error(`本地翻译缓存已清空，但${failed.length}个账号网页（${names}${failed.length>3?'等':''}）的旧译文未确认清除；请刷新这些账号网页后重试。`);
    }
    return {pendingPageCount:results.filter(result=>result.value===false).length};
  }
  command(request,action,text) {
    if(this.getSettings().readOnlyInspection)return Promise.reject(new Error('只读结构检查期间不修改草稿或提交消息'));
    if (!this.valid(request.record,request.revision)) return Promise.reject(new Error('网页已变化，请重新操作'));
    const commandId=randomUUID(),record=request.record,contextRevision=record.contextRevision??0;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.commands.delete(commandId);reject(new Error('网页没有确认操作结果，请检查草稿，不要重复发送'));},8000);
      this.commands.set(commandId,{accountId:request.accountId,requestId:request.id,action,text,pageToken:record.pageToken,conversationKey:request.conversationKey,revision:request.revision,contextRevision,resolve,reject,timer});
      try {record.view.webContents.send('free:chat:command',{commandId,draftId:request.draftId,action,text,conversationKey:request.conversationKey,pageToken:record.pageToken});}
      catch(error) {clearTimeout(timer);this.commands.delete(commandId);reject(error);}
    });
  }
  async confirm(input) {
    if(this.getSettings().readOnlyInspection)throw new Error('只读结构检查期间不确认或提交消息');
    const request=this.pending.get(input.requestId);
    if (!request) {
      if (input.action==='cancel') {
        if(this.cancelling.has(input.requestId))return this.cancelling.get(input.requestId);
        if(this.submitted.has(input.requestId))throw new Error('提交已触发，无法撤回，请检查网页聊天记录');
        return {ok:true};
      }
      throw new Error('发送确认已失效，请回到聊天框重试');
    }
    if (input.action==='cancel') return this.cancel(request,'已取消提交，草稿已保留');
    if (!['send','fill','original'].includes(input.action)) throw new Error('未知发送操作');
    if(request.stagedNative&&input.action!=='send')throw new Error('请在原网页编辑译文并再次发送，不能跳过翻译发送原文');
    if (request.busy) throw new Error('正在处理此草稿，请勿重复操作');
    if (this.getSelectedId()!==request.accountId) throw new Error('当前账号已改变，请重新准备发送');
    if (Date.now()-request.created>5*60000) {this.cancel(request,'发送确认已过期');throw new Error('发送确认已过期，请重新操作');}
    if (input.action!=='original'&&request.stage!=='ready') throw new Error('尚未取得译文');
    const text=input.action==='original'?request.original:this.input(input.text??request.text,'译文');
    const translation=this.contextPolicy(request.record,request);
    if (input.action!=='fill'&&prohibitsChinese(translation,text)) throw new Error('译文仍含汉字，已阻止发送；请修改内容或关闭“禁止发中文”');
    request.busy=true;
    try {
      await this.command(request,input.action==='fill'?'fill':'send',text);
      if (this.pending.get(request.id)!==request||!this.valid(request.record,request.revision)||this.getSelectedId()!==request.accountId) throw new Error('发送确认状态已变化，请先检查网页聊天记录再操作');
      this.pending.delete(request.id);
      if(input.action!=='fill')this.rememberSubmission(request.id);
      return {ok:true};
    } finally {request.busy=false;}
  }
  rememberSubmission(id) {this.submitted.add(id);if(this.submitted.size>100)this.submitted.delete(this.submitted.values().next().value);}
  cancel(request,reason) {
    if(this.cancelling.has(request.id))return this.cancelling.get(request.id);
    if (!this.pending.delete(request.id)) return Promise.resolve({ok:true});
    request.controller?.abort(new Error(reason||'发送翻译已取消'));
    for (const [id,command] of this.commands) if (command.requestId===request.id) {
      clearTimeout(command.timer);this.commands.delete(id);command.reject(new Error('发送确认已取消，请先核对网页聊天记录再操作'));
    }
    const operation=(async()=>{
      try {
        if(!this.valid(request.record,request.revision))throw new Error('网页已关闭，无法确认先前提交状态，请核对聊天记录');
        await this.command(request,'cancel','');
        this.send(this.envelope(request,'cancelled',{error:reason}));
        return {ok:true};
      }catch(error){
        if(error.submitted)this.rememberSubmission(request.id);
        this.send(this.envelope(request,'cancel-failed',{error:error.message}));
        throw error;
      }
    })();
    this.cancelling.set(request.id,operation);
    operation.finally(()=>this.cancelling.delete(request.id)).catch(()=>{});
    return operation;
  }
  invalidate(id,reason='账号会话已关闭') {
    const caption=this.captionRequests.get(this.views.get(id));caption?.controller.abort(new Error(reason));
    this.views.get(id)?.smartReplyController?.abort();
    for (const request of [...this.pending.values()]) if (request.accountId===id) this.cancel(request,reason).catch(()=>{});
  }
  drop(id) {
    const record=this.views.get(id);if(record)this.translationQueue.cancel(record,'账号会话已关闭，翻译已取消');
    this.views.get(id)?.smartReplyController?.abort();
    this.invalidate(id);this.cache.clear();
    for (const [commandId,command] of this.commands) if(command.accountId===id) {clearTimeout(command.timer);this.commands.delete(commandId);command.reject(new Error('账号会话已关闭'));}
  }
  close() {
    if(this.closed)return;this.closed=true;this.translationQueue.close();
    for(const request of [...this.pending.values()])this.cancel(request,'程序已退出，发送已取消').catch(()=>{});
    for(const command of this.commands.values()){clearTimeout(command.timer);command.reject(new Error('程序已退出，网页操作已取消'));}this.commands.clear();
  }
}
module.exports={ChatBridge,skipOutgoingTranslation,smartReplyError};
