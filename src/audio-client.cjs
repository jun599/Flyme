'use strict';
const {webURL}=require('./core.cjs');
const {isGeminiEndpoint}=require('./service-config.js');
const {GeminiClientError,transcribeGeminiAudio}=require('./gemini-client.cjs');

const AUDIO_LIMITS=Object.freeze({maxAudioBytes:25_000_000,maxResponseBytes:2_000_000,maxTextChars:30_000,timeoutMs:120_000});
const FORMATS=new Map([
  ['audio/flac',['flac']],['audio/x-flac',['flac']],
  ['audio/mpeg',['mp3','mpeg','mpga']],['audio/mp3',['mp3']],
  ['audio/mp4',['mp4','m4a']],['video/mp4',['mp4','m4a']],['application/mp4',['mp4','m4a']],
  ['audio/m4a',['m4a']],['audio/x-m4a',['m4a']],
  ['audio/ogg',['ogg']],['application/ogg',['ogg']],
  ['audio/wav',['wav']],['audio/wave',['wav']],['audio/x-wav',['wav']],
  ['audio/webm',['webm']],['video/webm',['webm']]
]);

class AudioClientError extends Error {
  constructor(code,message,status) {super(message);this.name='AudioClientError';this.code=code;if(status!==undefined)this.status=status;}
}
function fail(code,message,status) {return new AudioClientError(code,message,status);}
function limit(options,name) {
  const value=options[name]??AUDIO_LIMITS[name];
  if(!Number.isSafeInteger(value)||value<1||value>AUDIO_LIMITS[name])throw fail('INVALID_INPUT','音频请求限制无效');
  return value;
}
function transcriptionURL(endpoint) {
  let url;
  try {url=new URL(webURL(endpoint,'音频 API 地址'));}catch {throw fail('INVALID_CONFIG','请配置有效的音频 API 地址');}
  if(isGeminiEndpoint(url.href))throw fail('INVALID_CONFIG','Gemini 地址不支持当前语音识别接口，请配置独立的 OpenAI 兼容语音服务');
  if(url.search||url.hash)throw fail('INVALID_CONFIG','音频 API 地址不能包含查询参数或片段');
  url.pathname=url.pathname.replace(/\/(?:chat\/completions|models|audio\/transcriptions)\/?$/,'').replace(/\/$/,'')+'/audio/transcriptions';
  return url.href;
}
function validateAudio(config,input,options) {
  const maxAudioBytes=limit(options,'maxAudioBytes'),maxResponseBytes=limit(options,'maxResponseBytes'),maxTextChars=limit(options,'maxTextChars'),timeoutMs=limit(options,'timeoutMs');
  if(!input||!(input.data instanceof Uint8Array)||!input.data.byteLength)throw fail('INVALID_INPUT','请提供非空音频字节');
  if(input.data.byteLength>maxAudioBytes)throw fail('AUDIO_TOO_LARGE','音频超过本地上传大小限制');
  const mimeType=typeof input.mimeType==='string'?input.mimeType.split(';',1)[0].trim().toLowerCase():'';
  const extensions=FORMATS.get(mimeType);
  if(!extensions)throw fail('UNSUPPORTED_AUDIO','音频格式不受支持，请使用 flac/mp3/mp4/mpeg/mpga/m4a/ogg/wav/webm');
  const filename=input.filename??`audio.${extensions[0]}`;
  if(typeof filename!=='string'||!filename||filename.length>160||/[\\/\x00-\x1f\x7f]/.test(filename)||!extensions.includes(filename.split('.').at(-1)?.toLowerCase()))throw fail('INVALID_INPUT','音频文件名或扩展名与格式不匹配');
  // This is deliberately separate from config.model, which is a text model.
  const model=input.model??config?.audioModel;
  if(typeof model!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(model))throw fail('INVALID_CONFIG','请单独配置音频转写模型名称');
  const {language,languages}=input;
  if(language!==undefined&&languages!==undefined)throw fail('INVALID_INPUT','音频 language 和 languages 不能同时填写');
  if(language!==undefined&&(typeof language!=='string'||! /^[a-z]{2}$/.test(language)))throw fail('INVALID_INPUT','音频语言需使用 ISO-639-1 两字母代码');
  if(languages!==undefined&&(!Array.isArray(languages)||!languages.length||languages.length>20||languages.some(value=>typeof value!=='string'||! /^[a-z]{2}$/.test(value))))throw fail('INVALID_INPUT','音频 languages 需为有限的两字母语言代码列表');
  return {url:transcriptionURL(config?.endpoint),mimeType,filename,model,language,languages,maxAudioBytes,maxResponseBytes,maxTextChars,timeoutMs};
}
function checkResponse(response) {
  if(!response||typeof response.ok!=='boolean'||!Number.isInteger(response.status))throw fail('INVALID_RESPONSE','音频服务响应无效');
  if(response.ok)return;
  const errors={401:['UNAUTHORIZED','音频服务密钥无效或无权限'],403:['FORBIDDEN','音频服务拒绝访问'],413:['AUDIO_TOO_LARGE','音频服务拒绝了过大的文件'],429:['RATE_LIMITED','音频服务额度或请求频率受限']};
  const [code,message]=errors[response.status]??['HTTP_ERROR','音频服务请求失败'];
  throw fail(code,`${message}（HTTP ${response.status}）`,response.status);
}

/** Explicit, one-shot transcription only. No file/URL loading, retries, or text-model fallback. */
async function transcribeAudio(config,input,options={}) {
  if(config?.configurationError)throw fail('INVALID_CONFIG','语音服务的提供方与复用凭据不匹配，请重新配置语音服务');
  if(config?.provider==='gemini'){
    try{return await transcribeGeminiAudio(config,input,options);}catch(error){
      if(!(error instanceof GeminiClientError))throw fail('NETWORK_ERROR','Gemini 音频转写未完成');
      const codes={AI_INPUT:'INVALID_INPUT',AI_CONFIG:'INVALID_CONFIG',AI_NETWORK:'NETWORK_ERROR',AI_TIMEOUT:'TIMEOUT',AI_CANCELLED:'CANCELLED',AI_INVALID_RESPONSE:'INVALID_RESPONSE',AI_INCOMPLETE:'INVALID_RESPONSE',AI_REFUSED:'FORBIDDEN',AI_LIMIT:'RESPONSE_TOO_LARGE',AI_CLEANUP_FAILED:'CLEANUP_FAILED',AUDIO_TOO_LARGE:'AUDIO_TOO_LARGE',UNSUPPORTED_AUDIO:'UNSUPPORTED_AUDIO'};
      const httpCodes={401:'UNAUTHORIZED',403:'FORBIDDEN',413:'AUDIO_TOO_LARGE',429:'RATE_LIMITED'};
      const code=error.code==='AI_HTTP'?(httpCodes[error.status]??'HTTP_ERROR'):(error.code==='AI_LIMIT'&&error.limit==='text'?'TEXT_TOO_LARGE':codes[error.code]??'NETWORK_ERROR');
      const result=fail(code,error.message,error.status);
      if(error.cleanupIncomplete)result.cleanupIncomplete=true;
      throw result;
    }
  }
  const {decode=String,fetcher=fetch,signal}=options;
  if(signal?.aborted)throw fail('CANCELLED','音频转写已取消');
  const valid=validateAudio(config,input,options);
  let key='';
  try {key=config?.apiKeyEncrypted?decode(config.apiKeyEncrypted):'';}catch {throw fail('INVALID_CONFIG','无法读取已保存的音频服务密钥');}
  if(typeof key!=='string'||key.length>32768||/[\r\n]/.test(key))throw fail('INVALID_CONFIG','音频服务密钥格式无效');
  if(typeof fetcher!=='function')throw fail('INVALID_CONFIG','音频请求客户端无效');
  const body=new FormData();
  body.append('file',new Blob([input.data],{type:valid.mimeType}),valid.filename);
  body.append('model',valid.model);body.append('response_format','json');
  if(valid.language!==undefined)body.append('language',valid.language);
  if(valid.languages!==undefined)for(const language of new Set(valid.languages))body.append('languages[]',language);
  const controller=new AbortController();let timedOut=false,reader;
  const cancel=()=>controller.abort();
  signal?.addEventListener('abort',cancel,{once:true});
  if(signal?.aborted)cancel();
  const timer=setTimeout(()=>{timedOut=true;controller.abort();},valid.timeoutMs);
  let rejectAbort;
  const aborted=new Promise((_,reject)=>{rejectAbort=()=>reject(fail(timedOut?'TIMEOUT':'CANCELLED',timedOut?'音频转写请求超时':'音频转写已取消'));});
  controller.signal.addEventListener('abort',rejectAbort,{once:true});
  // An injected transport must not be able to bypass cancellation by ignoring signal.
  const wait=promise=>{
    if(controller.signal.aborted)throw fail(timedOut?'TIMEOUT':'CANCELLED',timedOut?'音频转写请求超时':'音频转写已取消');
    return Promise.race([promise,aborted]);
  };
  try {
    const response=await wait(Promise.resolve().then(()=>{
      if(controller.signal.aborted)throw fail(timedOut?'TIMEOUT':'CANCELLED',timedOut?'音频转写请求超时':'音频转写已取消');
      return fetcher(valid.url,{method:'POST',headers:key?{Authorization:`Bearer ${key}`}:{},body,redirect:'error',signal:controller.signal});
    }));
    checkResponse(response);
    const declared=response.headers?.get('content-length');
    if(declared&&/^\d+$/.test(declared)&&Number(declared)>valid.maxResponseBytes)throw fail('RESPONSE_TOO_LARGE','音频服务响应超过本地大小限制');
    if(!/^application\/(?:[\w.+-]*\+)?json(?:\s*;|$)/i.test(response.headers?.get('content-type')??''))throw fail('INVALID_RESPONSE','音频服务没有返回 JSON');
    if(!response.body?.getReader)throw fail('INVALID_RESPONSE','音频服务响应为空');
    reader=response.body.getReader();const decoder=new TextDecoder('utf-8',{fatal:true});let bytes=0,raw='';
    while(true) {
      const next=await wait(reader.read());if(next.done)break;
      if(!(next.value instanceof Uint8Array))throw fail('INVALID_RESPONSE','音频服务响应字节无效');
      bytes+=next.value.byteLength;if(bytes>valid.maxResponseBytes)throw fail('RESPONSE_TOO_LARGE','音频服务响应超过本地大小限制');
      try {raw+=decoder.decode(next.value,{stream:true});}catch {throw fail('INVALID_RESPONSE','音频服务响应编码无效');}
    }
    let data;
    try {raw+=decoder.decode();data=JSON.parse(raw);}catch {throw fail('INVALID_RESPONSE','音频服务没有返回有效 JSON');}
    if(!data||typeof data!=='object'||Array.isArray(data)||data.error||typeof data.text!=='string'||!data.text.trim())throw fail('INVALID_RESPONSE','音频服务没有返回有效转写文字');
    if(data.text.length>valid.maxTextChars)throw fail('TEXT_TOO_LARGE','转写文字超过本地保存上限');
    if(data.languages!==undefined&&(!Array.isArray(data.languages)||data.languages.length>100||data.languages.some(value=>!value||typeof value.code!=='string'||! /^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/.test(value.code))))throw fail('INVALID_RESPONSE','音频服务返回的语言信息无效');
    if(controller.signal.aborted)throw fail(timedOut?'TIMEOUT':'CANCELLED',timedOut?'音频转写请求超时':'音频转写已取消');
    return {text:data.text,...(data.languages!==undefined?{languages:data.languages.map(value=>({code:value.code}))}:{})};
  } catch(error) {
    if(controller.signal.aborted)throw fail(timedOut?'TIMEOUT':'CANCELLED',timedOut?'音频转写请求超时':'音频转写已取消');
    if(error instanceof AudioClientError)throw error;
    throw fail('NETWORK_ERROR','音频服务连接失败，请检查网络或 API 地址');
  } finally {
    clearTimeout(timer);signal?.removeEventListener('abort',cancel);controller.signal.removeEventListener('abort',rejectAbort);
    if(reader)void reader.cancel().catch(()=>{});
    controller.abort();
  }
}

module.exports={AUDIO_LIMITS,AudioClientError,transcribeAudio};
