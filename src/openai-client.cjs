'use strict';
const {completionURL,validateMessages,webURL}=require('./core.cjs');
const {readJSONResponse,checkCompletionChoice,completionText}=require('./service-response.cjs');

function credentials(config,decode) {
  if (!config?.endpoint) throw new Error('请先保存 OpenAI API 地址');
  const key=config.apiKeyEncrypted?decode(config.apiKeyEncrypted):'';
  return {'Content-Type':'application/json',...(key?{Authorization:`Bearer ${key}`}:{})};
}
function checkResponse(response) {
  if (response.ok) return;
  void response.body?.cancel().catch(()=>{});
  const reason={401:'密钥无效或无权限',403:'当前服务拒绝访问',429:'额度或请求频率受限'}[response.status]||'服务请求失败';
  throw new Error(`${reason}（HTTP ${response.status}）`);
}
async function listModels(config,{decode=String,fetcher=fetch,signal}={}) {
  const url=new URL(webURL(config?.endpoint,'API 地址'));
  url.pathname=url.pathname.replace(/\/(?:chat\/completions|models)\/?$/,'').replace(/\/$/,'')+'/models';
  const abortSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000);
  const response=await fetcher(url.href,{headers:credentials(config,decode),redirect:'error',signal:abortSignal});
  checkResponse(response);
  const data=await readJSONResponse(response,{signal:abortSignal,invalidMessage:'模型列表不是有效 JSON',tooLargeMessage:'模型列表响应过大'});
  if (!Array.isArray(data?.data)) throw new Error('模型列表格式不正确');
  return {models:[...new Set(data.data.map(m=>m?.id).filter(id=>typeof id==='string'&&id.length<=200))].sort()};
}
async function askAIStream(config,messages,{decode=String,fetcher=fetch,signal,onDelta=()=>{},system}={}) {
  const valid=validateMessages(messages);
  if (!valid.length||!config?.model) throw new Error('请先输入问题并保存 AI 模型名称');
  const abortSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(120000)]):AbortSignal.timeout(120000);
  const requestMessages=system?[{role:'system',content:system},...valid]:valid;
  const response=await fetcher(completionURL(config.endpoint),{method:'POST',headers:credentials(config,decode),redirect:'error',signal:abortSignal,body:JSON.stringify({model:config.model,messages:requestMessages,stream:true,store:false})});
  checkResponse(response);
  let result='';
  const append=delta=>{
    if (typeof delta!=='string'||!delta) return;
    result+=delta;
    if (result.length>30000) throw new Error('AI 回答超过本地保存上限');
    onDelta({delta,text:result});
  };
  if (!response.headers.get('content-type')?.includes('text/event-stream')) {
    const data=await readJSONResponse(response,{signal:abortSignal,invalidMessage:'AI 没有返回有效 JSON 或事件流',tooLargeMessage:'AI 响应过大'});
    append(completionText(data));
  } else {
    if (!response.body) throw new Error('AI 事件流为空');
    const reader=response.body.getReader(),decoder=new TextDecoder();
    let buffer='',bytes=0,done=false,finished=false;
    const event=block=>{
      const data=block.split('\n').filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
      if (!data) return;
      if (data==='[DONE]') {done=true;return;}
      let chunk;try {chunk=JSON.parse(data);}catch {throw new Error('AI 事件流数据无效');}
      if (chunk.error) throw new Error('AI 服务中断了回答，请检查额度或服务状态');
      for (const choice of chunk.choices??[]) {
        if (choice.index&&choice.index!==0) continue;
        checkCompletionChoice(choice);
        if (choice.finish_reason==='stop') finished=true;
        append(choice.delta?.content??choice.delta?.refusal);
      }
    };
    try {
      while (!done) {
        if (abortSignal.aborted) throw abortSignal.reason;
        const next=await reader.read();
        if (next.done) break;
        bytes+=next.value.byteLength;if (bytes>2_000_000) throw new Error('AI 事件流过大');
        buffer+=decoder.decode(next.value,{stream:true}).replace(/\r/g,'');
        let boundary;
        while ((boundary=buffer.indexOf('\n\n'))!==-1) {const block=buffer.slice(0,boundary);buffer=buffer.slice(boundary+2);event(block);if(done)break;}
      }
      buffer+=decoder.decode();
      if (!done&&buffer.trim()) event(buffer);
      if (!done&&!finished) throw new Error('AI 连接提前结束，回答未完成');
    } finally {await reader.cancel().catch(()=>{});}
  }
  if (abortSignal.aborted) throw abortSignal.reason;
  if (!result.trim()) throw new Error('AI 服务没有返回文本');
  return {text:result};
}
module.exports={askAIStream,listModels};
