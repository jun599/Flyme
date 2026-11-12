'use strict';
const MAX_JSON_BYTES=2_000_000;

function serviceError(code,message,status) {
  const error=new Error(message);
  if(code)error.code=code;
  if(status!==undefined)error.status=status;
  return error;
}
function responseReader(response,signal) {
  const reader=response?.body?.getReader?.();
  if(!reader)return null;
  let onAbort;
  const aborted=signal?new Promise((_,reject)=>{onAbort=()=>reject(signal.reason||new Error('服务请求已取消'));signal.addEventListener('abort',onAbort,{once:true});}):null;
  return {
    read(){if(signal?.aborted)throw signal.reason||new Error('服务请求已取消');return aborted?Promise.race([reader.read(),aborted]):reader.read();},
    close(){signal?.removeEventListener('abort',onAbort);void reader.cancel().catch(()=>{});reader.releaseLock();}
  };
}

// Bound transport bytes before decoding or parsing, including responses whose
// Content-Length is missing or incorrect. The caller's signal covers body reads.
async function readJSONResponse(response,{signal,maxBytes=MAX_JSON_BYTES,invalidMessage='服务没有返回有效 JSON',tooLargeMessage='服务响应过大',invalidCode,tooLargeCode,readError}={}) {
  let reader;
  try {
    reader=responseReader(response,signal);
    if(signal?.aborted)throw signal.reason||new Error('服务请求已取消');
    if(!reader)throw serviceError(invalidCode,invalidMessage);
    const declared=response.headers?.get('content-length');
    if(declared&&/^\d+$/.test(declared)&&Number(declared)>maxBytes)throw serviceError(tooLargeCode,tooLargeMessage);
    const decoder=new TextDecoder('utf-8',{fatal:true});let bytes=0,raw='';
    while(true){
      if(signal?.aborted)throw signal.reason||new Error('服务请求已取消');
      let next;try{next=await reader.read();}catch(error){throw readError?readError(error):error;}
      if(next.done)break;
      if(!(next.value instanceof Uint8Array))throw serviceError(invalidCode,invalidMessage);
      bytes+=next.value.byteLength;if(bytes>maxBytes)throw serviceError(tooLargeCode,tooLargeMessage);
      try{raw+=decoder.decode(next.value,{stream:true});}catch{throw serviceError(invalidCode,invalidMessage);}
    }
    if(signal?.aborted)throw signal.reason||new Error('服务请求已取消');
    try{return JSON.parse(raw+decoder.decode());}catch{throw serviceError(invalidCode,invalidMessage);}
  } finally {
    reader?.close();
  }
}
function checkCompletionChoice(choice) {
  if(choice?.finish_reason==='length')throw serviceError('AI_LIMIT','AI 回答被长度限制截断，未保存为完整回答');
  if(choice?.finish_reason==='content_filter')throw serviceError('AI_REFUSED','AI 服务过滤了回答');
  if(['tool_calls','function_call'].includes(choice?.finish_reason))throw serviceError('AI_INCOMPLETE','AI 服务返回了未处理的工具调用，未返回完整文本');
}
function completionText(data) {
  if(data?.error)throw serviceError('AI_INVALID_RESPONSE','AI 服务未完成回答，请检查额度或服务状态');
  const choice=data?.choices?.[0];checkCompletionChoice(choice);
  if(choice?.message?.refusal)throw serviceError('AI_REFUSED','AI 服务拒绝了本次请求');
  return choice?.message?.content;
}
module.exports={MAX_JSON_BYTES,readJSONResponse,checkCompletionChoice,completionText,serviceError,responseReader};
