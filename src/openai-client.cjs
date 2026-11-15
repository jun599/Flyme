'use strict';
const {MIMEType}=require('node:util');
const {completionURL,validateMessages,webURL}=require('./core.cjs');
const {readJSONResponse,checkCompletionChoice,completionText,serviceError,responseReader}=require('./service-response.cjs');
const {inferProfile,modelSupports}=require('./service-config.js');

const AI_CODES=new Set(['AI_INPUT','AI_CONFIG','AI_HTTP','AI_NETWORK','AI_TIMEOUT','AI_CANCELLED','AI_INVALID_RESPONSE','AI_INCOMPLETE','AI_REFUSED','AI_LIMIT','AI_UNKNOWN']);
function failure(error,signal,transport=false) {
  if(signal?.aborted||['AbortError','TimeoutError'].includes(error?.name)) {
    const timeout=(signal?.aborted?signal.reason:error)?.name==='TimeoutError';
    const result=serviceError(timeout?'AI_TIMEOUT':'AI_CANCELLED',timeout?'AI 请求超时':'AI 请求已取消');
    result.name=timeout?'TimeoutError':'AbortError';return result;
  }
  // ERR_INVALID_STATE is a broken reader/adapter lifecycle, not a network fault.
  if(transport&&error?.code!=='ERR_INVALID_STATE')return serviceError('AI_NETWORK','AI 服务请求或读取失败，请检查网络或服务地址');
  if(!transport&&AI_CODES.has(error?.code))return error;
  return serviceError('AI_UNKNOWN','AI 客户端未能完成请求（未知错误）');
}
async function fetchResponse(fetcher,url,options) {
  try{return await fetcher(url,options);}catch(error){throw failure(error,options.signal,true);}
}

function credentials(config,decode) {
  if (!config?.endpoint) throw serviceError('AI_CONFIG','请先保存 OpenAI API 地址');
  let key;try{key=config.apiKeyEncrypted?decode(config.apiKeyEncrypted):'';}catch{throw serviceError('AI_CONFIG','无法读取已保存的 AI 服务密钥');}
  if(typeof key!=='string')throw serviceError('AI_CONFIG','AI 服务密钥格式无效');
  const headers={'Content-Type':'application/json',...(key?{Authorization:`Bearer ${key}`}:{})};
  try{new Headers(headers);}catch{throw serviceError('AI_CONFIG','AI 服务密钥格式无效');}
  return headers;
}
function checkResponse(response) {
  if(!response||typeof response.ok!=='boolean'||!Number.isInteger(response.status)||response.status<100||response.status>599)throw serviceError('AI_INVALID_RESPONSE','AI 服务响应无效');
  if (response.ok) return;
  void response.body?.cancel().catch(()=>{});
  const reason={401:'密钥无效或无权限',403:'当前服务拒绝访问',429:'额度或请求频率受限'}[response.status]||'服务请求失败';
  throw serviceError('AI_HTTP',`${reason}（HTTP ${response.status}）`,response.status);
}
async function listModels(config,{decode=String,fetcher=fetch,signal,purpose='text'}={}) {
  if(config?.provider==='gemini')return require('./gemini-client.cjs').listGeminiModels(config,{decode,fetcher,signal,purpose});
  let url;try{url=new URL(webURL(config?.endpoint,'API 地址'));}catch{throw serviceError('AI_CONFIG','请先保存有效的 OpenAI API 地址');}
  url.pathname=url.pathname.replace(/\/(?:chat\/completions|models)\/?$/,'').replace(/\/$/,'')+'/models';
  const abortSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000);
  try{
    if(abortSignal.aborted)throw abortSignal.reason;
    const response=await fetchResponse(fetcher,url.href,{headers:credentials(config,decode),redirect:'error',signal:abortSignal});
    checkResponse(response);
    const data=await readJSONResponse(response,{signal:abortSignal,invalidMessage:'模型列表不是有效 JSON',tooLargeMessage:'模型列表响应过大',invalidCode:'AI_INVALID_RESPONSE',tooLargeCode:'AI_LIMIT',readError:error=>failure(error,abortSignal,true)});
    if (!Array.isArray(data?.data)) throw serviceError('AI_INVALID_RESPONSE','模型列表格式不正确');
    const official=inferProfile(config.endpoint)==='openai';
    return {models:[...new Set(data.data.map(m=>m?.id).filter(id=>typeof id==='string'&&id.length<=200&&(!official||modelSupports({kind:purpose,provider:'openai',model:id}))))].sort()};
  }catch(error){throw failure(error,abortSignal);}
}
async function askAIStream(config,messages,{decode=String,fetcher=fetch,signal,onDelta=()=>{},system}={}) {
  let valid;try{valid=validateMessages(messages);}catch{throw serviceError('AI_INPUT','AI 请求内容无效或超过本地上限');}
  if (!valid.length) throw serviceError('AI_INPUT','请先输入问题');
  if (typeof config?.model!=='string'||!config.model.trim()) throw serviceError('AI_CONFIG','请先保存 AI 模型名称');
  if(config.provider==='gemini')return require('./gemini-client.cjs').generateGemini(config,valid,{decode,fetcher,signal,onDelta,system});
  let url;try{url=completionURL(config.endpoint);}catch{throw serviceError('AI_CONFIG','请先保存有效的 OpenAI API 地址');}
  const abortSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(120000)]):AbortSignal.timeout(120000);
  const requestMessages=system?[{role:'system',content:system},...valid]:valid;
  let result='';
  const append=delta=>{
    if (typeof delta!=='string'||!delta) return;
    result+=delta;
    if (result.length>30000) throw serviceError('AI_LIMIT','AI 回答超过本地保存上限');
    try{onDelta({delta,text:result});}catch{throw serviceError('AI_INCOMPLETE','AI 回答显示未完成');}
  };
  try{
    if(abortSignal.aborted)throw abortSignal.reason;
    const response=await fetchResponse(fetcher,url,{method:'POST',headers:credentials(config,decode),redirect:'error',signal:abortSignal,body:JSON.stringify({model:config.model,messages:requestMessages,stream:true,store:false})});
    checkResponse(response);
    const contentType=response.headers.get('content-type');let isStream=false;
    if(contentType)try{isStream=new MIMEType(contentType).essence==='text/event-stream';}catch{void response.body?.cancel().catch(()=>{});throw serviceError('AI_INVALID_RESPONSE','AI 响应类型无效');}
    if (!isStream) {
      const data=await readJSONResponse(response,{signal:abortSignal,invalidMessage:'AI 没有返回有效 JSON 或事件流',tooLargeMessage:'AI 响应过大',invalidCode:'AI_INVALID_RESPONSE',tooLargeCode:'AI_LIMIT',readError:error=>failure(error,abortSignal,true)});
      append(completionText(data));
    } else {
      const reader=responseReader(response,abortSignal);if(!reader)throw serviceError('AI_INVALID_RESPONSE','AI 事件流为空');
      const decoder=new TextDecoder('utf-8',{fatal:true});
      let buffer='',bytes=0,done=false,finished=false;
      const event=block=>{
        const data=block.split('\n').filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
        if (!data) return;
        if (data==='[DONE]') {done=true;return;}
        let chunk;try {chunk=JSON.parse(data);}catch {throw serviceError('AI_INVALID_RESPONSE','AI 事件流数据无效');}
        if(!chunk||typeof chunk!=='object'||Array.isArray(chunk)||chunk.choices!==undefined&&!Array.isArray(chunk.choices))throw serviceError('AI_INVALID_RESPONSE','AI 事件流数据无效');
        if (chunk.error) throw serviceError('AI_INVALID_RESPONSE','AI 服务中断了回答，请检查额度或服务状态');
        for (const choice of chunk.choices??[]) {
          if(!choice||typeof choice!=='object')throw serviceError('AI_INVALID_RESPONSE','AI 事件流数据无效');
          if (choice.index&&choice.index!==0) continue;
          checkCompletionChoice(choice);
          if (choice.finish_reason==='stop') finished=true;
          if(choice.delta?.refusal)throw serviceError('AI_REFUSED','AI 服务拒绝了本次请求');
          if(choice.delta?.content!=null&&typeof choice.delta.content!=='string')throw serviceError('AI_INVALID_RESPONSE','AI 事件流文本无效');
          append(choice.delta?.content);
        }
      };
      try {
        while (!done) {
          if (abortSignal.aborted) throw abortSignal.reason;
          let next;try{next=await reader.read();}catch(error){throw failure(error,abortSignal,true);}
          if (next.done) break;
          if(!(next.value instanceof Uint8Array))throw serviceError('AI_INVALID_RESPONSE','AI 事件流字节无效');
          bytes+=next.value.byteLength;if (bytes>2_000_000) throw serviceError('AI_LIMIT','AI 事件流过大');
          try{buffer+=decoder.decode(next.value,{stream:true}).replace(/\r/g,'');}catch{throw serviceError('AI_INVALID_RESPONSE','AI 事件流编码无效');}
          let boundary;
          while ((boundary=buffer.indexOf('\n\n'))!==-1) {const block=buffer.slice(0,boundary);buffer=buffer.slice(boundary+2);event(block);if(done)break;}
        }
        try{buffer+=decoder.decode();}catch{throw serviceError('AI_INVALID_RESPONSE','AI 事件流编码无效');}
        if (!done&&buffer.trim()) event(buffer);
        if (abortSignal.aborted)throw abortSignal.reason;
        if (!done&&!finished) throw serviceError('AI_INCOMPLETE','AI 连接提前结束，回答未完成');
      } finally {reader.close();}
    }
    if (abortSignal.aborted) throw abortSignal.reason;
    if (!result.trim()) throw serviceError('AI_INVALID_RESPONSE','AI 服务没有返回文本');
    return {text:result};
  }catch(error){throw failure(error,abortSignal);}
}
module.exports={askAIStream,listModels};
