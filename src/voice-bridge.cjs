'use strict';
const {randomUUID,createHash}=require('node:crypto');
const {AUDIO_LIMITS}=require('./audio-client.cjs');
const {TranslationCache}=require('./translation-cache.cjs');
const MIME=new Map([['audio/flac','flac'],['audio/x-flac','flac'],['audio/mpeg','mp3'],['audio/mp3','mp3'],['audio/mp4','mp4'],['video/mp4','mp4'],['application/mp4','mp4'],['audio/m4a','m4a'],['audio/x-m4a','m4a'],['audio/ogg','ogg'],['application/ogg','ogg'],['audio/wav','wav'],['audio/wave','wav'],['audio/x-wav','wav'],['audio/webm','webm'],['video/webm','webm']]);
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&Object.keys(value).every(key=>keys.includes(key));
const token=value=>typeof value==='string'&&/^[-\w]{8,100}$/.test(value);
const COMMON=['pageToken','challenge','configRevision','conversationId','conversationKey','anchor'];
// At most one audio is processed and 25 MB waits; queued pages retain only
// metadata until their IPC upload, and cancellation releases queued bytes.
const MAX_QUEUED_AUDIO_BYTES=AUDIO_LIMITS.maxAudioBytes;
const safeError=error=>({CANCELLED:'语音翻译已取消',TIMEOUT:'语音转写请求超时',UNAUTHORIZED:'音频服务密钥无效或无权限',FORBIDDEN:'音频服务拒绝访问',RATE_LIMITED:'音频服务额度或请求频率受限',AUDIO_TOO_LARGE:'音频超过上传大小限制',UNSUPPORTED_AUDIO:'音频格式不受支持',INVALID_CONFIG:'请在全局设置单独配置音频转写模型和服务',INVALID_RESPONSE:'音频服务返回的转写内容无效',RESPONSE_TOO_LARGE:'音频服务响应过大',TEXT_TOO_LARGE:'语音转写文字过长',NETWORK_ERROR:'音频服务连接失败',CLEANUP_FAILED:'远端测试或转写音频删除失败，请检查语音服务'}[error?.code]??'语音转写或翻译未完成，请检查服务配置后重试')+(error?.cleanupIncomplete===true?'；远端音频清理状态未能确认':'');

// Separate one-click audio capability: no URL, file path, model or endpoint is
// accepted from a guest. Native extraction remains in the page-owned adapter.
class VoiceBridge {
  constructor({ipcMain,views,getAccount,getSelectedId,isReadOnly=()=>false,getConfig,getTranslation,verifyContext,transcribe,translate,getTranslationIdentity=()=>'',onState=()=>{},cacheFile}) {
    Object.assign(this,{views,getAccount,getSelectedId,isReadOnly,getConfig,getTranslation,verifyContext,transcribe,translate,getTranslationIdentity,onState});
    this.registrations=new WeakMap();this.requests=new Map();this.cache=new Map();this.transcriptCache=new Map();this.cacheError='';this.closed=false;this.active=null;this.waiting=[];this.queuedAudioBytes=0;
    try {
      this.diskCache=new TranslationCache(cacheFile);
      for(const [bucket,entries]of Object.entries(this.diskCache.buckets))for(const [key,value]of Object.entries(entries)) {
        if(!/^[a-f0-9]{64}$/.test(key))throw new Error('语音缓存身份无效');
        if(bucket==='audio->transcript'){if(value.length>AUDIO_LIMITS.maxTextChars)throw new Error('转写缓存文字过长');}
        else this.cachedValue(value);
      }
    }catch{this.diskCache=null;this.cacheError='本地语音缓存无法读取，已保留原文件；请检查或备份该文件后处理';}
    ipcMain.on('free:voice:ready',(event,payload)=>{
      const record=this.record(event),registration=record&&this.registrations.get(record);
      if(!registration?.challenge||!exact(payload,['pageToken','challenge'])||!token(payload.pageToken)||payload.challenge!==registration.challenge||registration.pageToken)return;
      registration.pageToken=payload.pageToken;
    });
    ipcMain.on('free:voice:status',(event,payload)=>{
      const record=this.record(event),registration=record&&this.registrations.get(record);
      if(!registration?.pageToken||!exact(payload,['pageToken','challenge','state','reason','count'])||payload.pageToken!==registration.pageToken||payload.challenge!==registration.challenge||!['ready','unavailable','paused'].includes(payload.state)||!['','module-unavailable','native-binding-unavailable','main-world-unavailable','inspection-or-disabled','native-module-loading','native-module-not-declared','native-module-load-failed','native-contract-unavailable','native-voice-unavailable','new-voice-unconfirmed','voice-history-limit'].includes(payload.reason)||!Number.isSafeInteger(payload.count)||payload.count<0||payload.count>100)return;
      const snapshot={state:payload.state,reason:payload.reason,count:payload.count};
      if(JSON.stringify(record.voiceStatus)!==JSON.stringify(snapshot)){record.voiceStatus=snapshot;this.onState(record,snapshot);}
    });
    ipcMain.handle('free:voice:begin',(event,payload)=>this.begin(event,payload));
    ipcMain.handle('free:voice:transcribe',(event,payload)=>this.run(event,payload));
    ipcMain.on('free:voice:cancel',(event,payload)=>{
      try{const record=this.capability(event,payload,['requestId']);const request=this.requests.get(payload.requestId);if(request?.record===record&&request.anchor===payload.anchor)this.cancel(request);}catch{/* An old document cannot cancel another page's task. */}
    });
  }
  register(record) {
    if(this.registrations.has(record))return;
    this.reset(record);
    const contents=record.view.webContents;let recovery=null;
    const challenge=(sendConfig=true)=>{
      this.reset(record);
      if(this.closed||this.isReadOnly()||this.views.get(record.id)!==record||contents.isDestroyed())return;
      const registration=this.registrations.get(record);registration.challenge=randomUUID();
      if(sendConfig)this.configure(record);
      try{contents.send('free:voice:challenge',{challenge:registration.challenge});}catch{registration.challenge='';}
    };
    contents.on('did-start-navigation',(details,_url,isInPlace,isMainFrame)=>{
      if(!(details?.isMainFrame??isMainFrame)||(details?.isSameDocument??isInPlace))return;
      recovery??=this.registrations.get(record)?.challenge?{frame:contents.mainFrame,url:contents.mainFrame.url}:null;
      this.reset(record);
    });
    contents.on('did-navigate',()=>{recovery=null;});
    contents.on('dom-ready',()=>{recovery=null;challenge();});
    contents.on('did-stop-loading',()=>{
      if(!recovery||contents.isDestroyed()||contents.isLoadingMainFrame())return;
      const prior=recovery;recovery=null;
      if(contents.mainFrame!==prior.frame||contents.mainFrame.url!==prior.url||this.registrations.get(record)?.challenge||this.record({sender:contents,senderFrame:contents.mainFrame})!==record)return;
      // A new nonce cannot revive requests cancelled at navigation start.
      challenge(false);
    });
    contents.once('destroyed',()=>{recovery=null;this.reset(record);this.registrations.delete(record);});
  }
  reset(record) {this.cancelRecord(record);this.registrations.set(record,{challenge:'',pageToken:''});record.voiceStatus=null;}
  record(event) {
    if(this.closed||this.isReadOnly())return null;
    for(const record of this.views.values()) {
      const wc=record.view.webContents;
      if(!this.registrations.has(record)||wc.isDestroyed()||event.sender!==wc||event.senderFrame!==wc.mainFrame)continue;
      try {
        const account=this.getAccount(record.id),url=new URL(event.senderFrame.url);
        if(!account||account.isOff)return null;
        if(['whatsapp','whatsapp-pure'].includes(account.platform)&&url.origin==='https://web.whatsapp.com')return record;
        if(account.platform==='telegram-k'&&url.origin==='https://web.telegram.org'&&/^\/k(?:\/|$)/.test(url.pathname))return record;
        if(account.platform==='telegram-z'&&url.origin==='https://web.telegram.org'&&/^\/(?:a|z)(?:\/|$)/.test(url.pathname))return record;
      }catch{return null;}
    }
    return null;
  }
  capability(event,payload,extra=[]) {
    const record=this.record(event),registration=record&&this.registrations.get(record);
    const automatic=payload?.automatic===true,keys=[...COMMON,...extra,...(Object.hasOwn(payload??{},'automatic')?['automatic']:[])];
    if(!record||!exact(payload,keys)||Object.hasOwn(payload,'automatic')&&typeof payload.automatic!=='boolean'||!registration.pageToken||payload.pageToken!==registration.pageToken||payload.challenge!==registration.challenge||!token(payload.anchor)||!Number.isSafeInteger(payload.configRevision)||payload.configRevision<1||payload.configRevision!==record.chatConfigRevision||!automatic&&this.getSelectedId()!==record.id||typeof payload.conversationId!=='string'||!payload.conversationId||payload.conversationId.length>500||typeof payload.conversationKey!=='string'||!payload.conversationKey||payload.conversationKey.length>2000||payload.conversationId!==record.context?.conversationId||payload.conversationKey!==record.context?.conversationKey)throw new Error('当前语音所属网页、账号、会话或配置已变化');
    const translation=this.verifyContext(record,payload);
    if(translation?.incoming!==true)throw new Error('当前聊天自动翻译已关闭，未上传语音');
    return record;
  }
  signature(record) {
    return JSON.stringify([this.registrations.get(record),this.getAccount(record.id)?.platform,record.chatConfigRevision,record.context,this.getConfig(record.id),this.getTranslation(record.id,record.context?.conversationId),this.getTranslationIdentity(record.id,record.context?.conversationId)]);
  }
  current(request) {
    if(request.controller.signal.aborted||this.closed||this.isReadOnly()||this.views.get(request.record.id)!==request.record||request.record.view.webContents.isDestroyed()||!request.automatic&&this.getSelectedId()!==request.record.id)return false;
    try {const translation=this.verifyContext(request.record,request.capability);return this.getConfig(request.record.id)?.enabled===true&&translation?.incoming===true&&this.signature(request.record)===request.signature&&!this.getAccount(request.record.id).isOff;}catch{return false;}
  }
  releaseQueuedAudio(request) {if(request.queuedAudioBytes){this.queuedAudioBytes-=request.queuedAudioBytes;request.queuedAudioBytes=0;}}
  cancel(request) {if(!request)return;request.controller.abort();clearInterval(request.watch);clearTimeout(request.timeout);this.waiting=this.waiting.filter(value=>value!==request);this.releaseQueuedAudio(request);request.audio=null;this.requests.delete(request.id);}
  cancelRecord(record) {for(const request of this.requests.values())if(request.record===record)this.cancel(request);}
  cancelManual(id) {for(const request of this.requests.values())if(request.record.id===id&&!request.automatic)this.cancel(request);}
  configure(record) {
    if(this.closed||record.view.webContents.isDestroyed())return;
    record.view.webContents.send('free:voice:config',{enabled:!this.isReadOnly()&&this.getConfig(record.id)?.enabled===true,automatic:true});
  }
  update(id) {for(const record of this.views.values())if(!id||record.id===id){this.cancelRecord(record);this.configure(record);}}
  begin(event,payload) {
    const record=this.capability(event,payload),config=this.getConfig(record.id);
    if(this.cacheError)throw new Error(this.cacheError);
    if(config?.enabled!==true)throw new Error('语音翻译已关闭，请先在翻译服务中开启');
    if(typeof config?.endpoint!=='string'||!config.endpoint||typeof config.audioModel!=='string'||!config.audioModel.trim())throw new Error('请先在全局设置单独保存音频转写模型和 API 服务');
    if(this.requests.size>=16&&![...this.requests.values()].some(request=>request.record===record))throw new Error('语音任务较多，请稍后点击重试');
    this.cancelRecord(record);
    const request={id:randomUUID(),record,anchor:payload.anchor,automatic:payload.automatic===true,capability:{...payload},config:{...config},signature:this.signature(record),controller:new AbortController(),stage:'extracting'};
    request.watch=setInterval(()=>{if(!this.current(request))this.cancel(request);},100);
    request.timeout=setTimeout(()=>this.cancel(request),180000);
    this.requests.set(request.id,request);
    return {requestId:request.id};
  }
  async wait(request,operation) {
    const {signal}=request.controller;
    if(signal.aborted)throw new Error('语音翻译已取消');
    let rejectAbort;
    const aborted=new Promise((_,reject)=>{rejectAbort=()=>reject(new Error('语音翻译已取消'));signal.addEventListener('abort',rejectAbort,{once:true});});
    try{return await Promise.race([Promise.resolve().then(()=>{if(signal.aborted)throw new Error('语音翻译已取消');return operation();}),aborted]);}
    finally{signal.removeEventListener('abort',rejectAbort);}
  }
  next() {
    if(this.active)return;
    while(this.waiting.length){const request=this.waiting.shift();if(!this.current(request)){this.cancel(request);continue;}this.releaseQueuedAudio(request);this.active=request;request.queueReady();return;}
  }
  async withSlot(request,operation) {
    try {
      await this.wait(request,()=>new Promise(resolve=>{request.queueReady=resolve;this.waiting.push(request);this.next();}));
      if(!this.current(request))throw new Error('语音翻译已取消');
      return await operation();
    }finally{request.queueReady=null;if(this.active===request){this.active=null;this.next();}}
  }
  cachedValue(raw) {
    const value=JSON.parse(raw);
    if(!exact(value,['transcript','text'])||typeof value.transcript!=='string'||!value.transcript.trim()||value.transcript.length>AUDIO_LIMITS.maxTextChars||typeof value.text!=='string'||!value.text.trim()||value.text.length>100000)throw new Error('语音译文缓存无效');
    return value;
  }
  async save(from,to,key,value,isCurrent) {
    try{await this.diskCache.setAsync(from,to,key,value,isCurrent);return {saved:true};}
    catch(error){const code=error.code||error.cause?.code;return {saved:false,code:typeof code==='string'&&/^[A-Z_0-9]{1,80}$/.test(code)?code:'VOICE_CACHE_WRITE_FAILED'};}
  }
  async run(event,payload) {
    const record=this.capability(event,payload,['requestId','data','mimeType']),request=this.requests.get(payload.requestId);
    if(!request||request.record!==record||request.anchor!==payload.anchor||request.automatic!==(payload.automatic===true)||request.stage!=='extracting'||!this.current(request))throw new Error('语音翻译任务已变化或已取消');
    if(!(payload.data instanceof Uint8Array)||!payload.data.byteLength||payload.data.byteLength>AUDIO_LIMITS.maxAudioBytes||!MIME.has(payload.mimeType)){this.cancel(request);throw new Error('语音字节或音频格式无效，未上传');}
    if(this.queuedAudioBytes+payload.data.byteLength>MAX_QUEUED_AUDIO_BYTES){this.cancel(request);throw new Error('语音队列音频较多，请稍后点击重试；本条尚未上传');}
    request.audio={data:payload.data,mimeType:payload.mimeType};request.queuedAudioBytes=payload.data.byteLength;this.queuedAudioBytes+=request.queuedAudioBytes;
    payload={...payload,data:undefined};
    request.stage='queued';
    const languages=this.getTranslation(record.id,payload.conversationId),from=languages?.from,to=languages?.to;
    if(typeof from!=='string'||!from||from.length>50||typeof to!=='string'||!to||to.length>50){this.cancel(request);throw new Error('语音翻译语言配置无效');}
    const audioHash=createHash('sha256').update(request.audio.data).digest('hex');
    const service={endpoint:request.config.endpoint,apiKeyEncrypted:request.config.apiKeyEncrypted,audioModel:request.config.audioModel,...(request.config.provider==='gemini'?{provider:'gemini'}:{})};
    const transcriptKey=createHash('sha256').update(JSON.stringify([record.id,audioHash,service])).digest('hex');
    const cacheKey=createHash('sha256').update(JSON.stringify([record.id,audioHash,service,from,to,this.getTranslationIdentity(record.id,payload.conversationId)])).digest('hex');
    const ensure=()=>{if(!this.current(request))throw new Error('页面、账号、会话或配置已变化，旧语音结果已丢弃');};
    try {
      return await this.withSlot(request,async()=>{
      let cached=this.cache.get(cacheKey);
      if(!cached){const raw=this.diskCache.get(from,to,cacheKey);if(raw!==undefined)cached={...this.cachedValue(raw),cacheSaved:true};}
      if(cached){ensure();return {...cached,cached:true};}
      let transcript=this.transcriptCache.get(transcriptKey);
      if(transcript===undefined)transcript=this.diskCache.get('audio','transcript',transcriptKey);
      if(transcript===undefined) {
        request.stage='transcribing';
        const result=await this.wait(request,()=>this.transcribe({...request.audio,filename:`voice.${MIME.get(request.audio.mimeType)}`,model:request.config.audioModel,config:request.config},request.controller.signal));
        request.audio=null;
        ensure();
        if(!result||typeof result.text!=='string'||!result.text.trim()||result.text.length>AUDIO_LIMITS.maxTextChars)throw new Error('转写服务未返回有效文字');
        transcript=result.text;this.transcriptCache.set(transcriptKey,transcript);
        if(this.transcriptCache.size>100)this.transcriptCache.delete(this.transcriptCache.keys().next().value);
        await this.wait(request,()=>this.save('audio','transcript',transcriptKey,transcript,()=>this.current(request)));ensure();
      }
      request.stage='translating';
      const translated=await this.wait(request,()=>this.translate(transcript,from,to,{signal:request.controller.signal,record,conversationId:payload.conversationId}));
      ensure();
      const text=typeof translated==='string'?translated:translated?.text;
      if(typeof text!=='string'||!text.trim()||text.length>100000)throw new Error('翻译服务未返回有效文字');
      const value={transcript,text},saved=await this.wait(request,()=>this.save(from,to,cacheKey,JSON.stringify(value),()=>this.current(request)));ensure();
      const result={...value,cacheSaved:saved.saved,...(!saved.saved?{cacheErrorCode:saved.code}:{})};this.cache.set(cacheKey,result);
      if(this.cache.size>100)this.cache.delete(this.cache.keys().next().value);
      return {...result,cached:false};
      });
    }catch(error){
      if(!this.current(request))throw new Error('语音翻译已取消，旧结果不会显示');
      throw new Error(safeError(error));
    }finally{this.cancel(request);}
  }
  async clearCache() {
    for(const request of this.requests.values())this.cancel(request);
    if(this.cacheError||!this.diskCache)throw new Error(this.cacheError||'本地语音缓存未就绪');
    try{await this.diskCache.clearAsync();}catch{throw new Error('本地语音缓存清空失败，原缓存已保留');}
    this.cache.clear();this.transcriptCache.clear();
    for(const record of this.views.values()) {
      const registration=this.registrations.get(record);
      if(!registration?.pageToken||record.view.webContents.isDestroyed())continue;
      try{record.view.webContents.send('free:voice:clear',{pageToken:registration.pageToken,challenge:registration.challenge});}catch{/* A departed page cannot retain an active cache task. */}
    }
  }
  close(){if(this.closeTask)return this.closeTask;this.closed=true;for(const request of this.requests.values())this.cancel(request);this.cache.clear();this.transcriptCache.clear();this.closeTask=this.diskCache?.close()??Promise.resolve();return this.closeTask;}
}
module.exports={VoiceBridge};
