'use strict';
const MAX_JSON_BYTES=2_000_000;

// Bound transport bytes before decoding or parsing, including responses whose
// Content-Length is missing or incorrect. The caller's signal covers body reads.
async function readJSONResponse(response,{signal,maxBytes=MAX_JSON_BYTES,invalidMessage='服务没有返回有效 JSON',tooLargeMessage='服务响应过大'}={}) {
  let reader,onAbort;
  const aborted=signal?new Promise((_,reject)=>{onAbort=()=>reject(signal.reason||new Error('服务请求已取消'));signal.addEventListener('abort',onAbort,{once:true});}):null;
  try {
    reader=response?.body?.getReader?.();
    if(signal?.aborted)throw signal.reason||new Error('服务请求已取消');
    if(!reader)throw new Error(invalidMessage);
    const declared=response.headers?.get('content-length');
    if(declared&&/^\d+$/.test(declared)&&Number(declared)>maxBytes)throw new Error(tooLargeMessage);
    const decoder=new TextDecoder('utf-8',{fatal:true});let bytes=0,raw='';
    while(true){
      if(signal?.aborted)throw signal.reason||new Error('服务请求已取消');
      const next=await(aborted?Promise.race([reader.read(),aborted]):reader.read());
      if(next.done)break;
      if(!(next.value instanceof Uint8Array))throw new Error(invalidMessage);
      bytes+=next.value.byteLength;if(bytes>maxBytes)throw new Error(tooLargeMessage);
      try{raw+=decoder.decode(next.value,{stream:true});}catch{throw new Error(invalidMessage);}
    }
    if(signal?.aborted)throw signal.reason||new Error('服务请求已取消');
    try{return JSON.parse(raw+decoder.decode());}catch{throw new Error(invalidMessage);}
  } finally {
    signal?.removeEventListener('abort',onAbort);
    if(reader){void reader.cancel().catch(()=>{});reader.releaseLock();}
  }
}
function checkCompletionChoice(choice) {
  if(choice?.finish_reason==='length')throw new Error('AI 回答被长度限制截断，未保存为完整回答');
  if(choice?.finish_reason==='content_filter')throw new Error('AI 服务过滤了回答');
  if(['tool_calls','function_call'].includes(choice?.finish_reason))throw new Error('AI 服务返回了未处理的工具调用，未返回完整文本');
}
function completionText(data) {
  if(data?.error)throw new Error('AI 服务未完成回答，请检查额度或服务状态');
  const choice=data?.choices?.[0];checkCompletionChoice(choice);
  return choice?.message?.content;
}
module.exports={MAX_JSON_BYTES,readJSONResponse,checkCompletionChoice,completionText};
