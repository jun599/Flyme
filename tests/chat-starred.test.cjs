'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/chat-preload.cjs'),'utf8'),reader=source.slice(source.indexOf('function readWhatsAppStarredInMainWorld()'),source.indexOf('function refreshWhatsAppStarred()'));
function row(id,remote,star=true,fromMe=false){
  const model={__x_id:{id,remote:{_serialized:remote},fromMe},__x_star:star,__x_t:1700000000};
  const result={model,isConnected:true,getClientRects:()=>[{}],getAttribute:name=>name==='data-id'?id:null,closest:()=>null,querySelectorAll:()=>[]};
  Object.defineProperty(result,'__reactProps$unit',{value:{msg:model}});return result;
}
function readerHarness(rows){const context=vm.createContext({document:{querySelectorAll:()=>rows},location:{origin:'https://web.whatsapp.com'}});vm.runInContext(reader,context);return{context,read:()=>JSON.parse(JSON.stringify(context.readWhatsAppStarredInMainWorld()))};}
test('星标原生reader按每条remote读取，拒绝非星标/缺方向/错误peer及非可见行',()=>{
  const a=row('STAR-A','15550000001@lid'),b=row('STAR-B','123-456@g.us',true,true),not=row('NOT-STAR','15550000003@lid',false),unknown=row('UNKNOWN','unconfirmed',true),hidden=row('HIDDEN','15550000004@lid',true);hidden.isConnected=false;
  const h=readerHarness([a,b,not,unknown,hidden]),result=h.read();assert.equal(result.length,2);assert.equal(result[0].remoteId,'15550000001@lid');assert.equal(result[1].type,'group');assert.equal(result[1].fromMe,true);
  a.model.__x_id.fromMe='unknown';assert.equal(h.read().length,1);h.context.location.origin='https://untrusted.invalid';assert.deepEqual(h.read(),[]);
});
test('重复标识对应冲突来源时拒绝整批星标元数据，不把DOM名称当身份',()=>{
  const h=readerHarness([row('REUSED','15550000001@lid'),row('REUSED','15550000002@lid')]);assert.deepEqual(h.read(),[]);
});
function starredGuest(){
  const a=row('STAR-A','15550000001@lid');let text='Public starred message';
  const element={isConnected:true,getClientRects:()=>[{}],closest:selector=>selector.includes('[data-id]')?a:null,contains:()=>false,compareDocumentPosition:()=>0,cloneNode:()=>({textContent:text,querySelectorAll:()=>[]})};
  a.querySelectorAll=()=>[element];
  const page=vm.createContext({document:{querySelectorAll:selector=>selector==='[data-id][data-testid]'?[a]:[]},location:{origin:'https://web.whatsapp.com'}});
  const requests=[],pending=[],sent=[],shown=[],ipcCallbacks=new Map();
  const document={readyState:'loading',addEventListener(){},querySelectorAll:selector=>selector==='[data-id][data-testid]'?[a]:[]};
  const ipcRenderer={on:(name,fn)=>ipcCallbacks.set(name,fn),send:(channel,payload)=>sent.push({channel,payload}),invoke:(channel,payload)=>{requests.push({channel,payload});return new Promise((resolve,reject)=>pending.push(Object.assign(resolve,{reject})));}};
  const ctx=vm.createContext({document,Node:{DOCUMENT_POSITION_FOLLOWING:4},window:{addEventListener(){}},location:{href:'https://web.whatsapp.com/',origin:'https://web.whatsapp.com'},crypto:{randomUUID:()=> 'starred-guest-page'},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},console,require:name=>{assert.equal(name,'electron');return{ipcRenderer,contextBridge:{executeInMainWorld({func}){return vm.runInContext('('+func.toString()+')()',page);}}};},shown});
  vm.runInContext(source,ctx);vm.runInContext("config={platform:'whatsapp',settings:{readOnlyInspection:false,historyTranslation:false},translation:{incoming:true,outgoing:true},conversationKey:'',configRevision:1};adapterName='whatsapp';adapter=adapters.whatsapp;status=()=>{};renderDoubleInput=()=>{};publishWhatsAppUnread=()=>{};checkPending=()=>{};showTranslation=(element,record)=>{if(record.fixtureRendered===record.result&&record.node?.isConnected)return;record.fixtureRendered=record.result;record.node={isConnected:true,remove(){this.isConnected=false;}};shown.push(record.result);};",ctx);
  return{a,element,requests,pending,sent,shown,run:code=>vm.runInContext(code,ctx),scan:()=>vm.runInContext('scan()',ctx)};
}

test('无聊天输入框的星标页使用生产scan/pump发来源只读请求；移除行后的迟到结果不显示',async()=>{
  const {element,requests,pending,sent,shown,scan}=starredGuest();scan();
  assert.equal(requests.length,1);assert.equal(requests[0].channel,'free:chat:translate');assert.equal(requests[0].payload.sourceConversationId,'15550000001@lid');assert.equal(requests[0].payload.conversationKey,'');assert.equal(requests[0].payload.star,true);assert.equal(sent.filter(x=>x.channel==='free:chat:prepare-send').length,0);
  element.isConnected=false;pending[0]({text:'Late translation'});await new Promise(setImmediate);assert.deepEqual(shown,[]);
});

test('星标原生remote在同一DOM行和相同短id/文字上换源，迟到成功或失败均失效并重新请求新来源',async()=>{
  for(const failed of [false,true]){
    const h=starredGuest();h.scan();
    const originalRow=h.a,originalElement=h.element,id=h.a.getAttribute('data-id');
    h.a.model.__x_id.remote._serialized='15550000002@lid';
    if(failed)h.pending[0].reject(Error('Source A failed late'));else h.pending[0]({text:'Late source A'});
    await new Promise(setImmediate);assert.deepEqual(h.shown,[]);
    assert.equal(h.a,originalRow);assert.equal(h.element,originalElement);assert.equal(h.a.getAttribute('data-id'),id);
    h.scan();assert.equal(h.requests.length,2);assert.equal(h.requests[1].payload.sourceConversationId,'15550000002@lid');
    assert.equal(h.requests[1].payload.sourceConversationKey,'whatsapp:15550000002@lid');assert.equal(h.requests[1].payload.sourceConversationType,'private');
    h.pending[1]({text:'Source B'});await new Promise(setImmediate);h.scan();assert.deepEqual(h.shown,['Source B']);
  }
});

test('星标已完成记录的来源三字段任一变化均退出scan快捷命中',async()=>{
  for(const field of ['sourceConversationId','sourceConversationKey','sourceConversationType']){
    const h=starredGuest();h.scan();h.pending[0]({text:'Source A'});await new Promise(setImmediate);h.scan();assert.deepEqual(h.shown,['Source A']);
    // Keep the DOM/native message ID fixed: each source field is independently
    // part of record identity, even if a future adapter uses another ID scheme.
    h.run(`for(const record of messages.values())record.${field}='stale-source';`);
    h.scan();assert.equal(h.requests.length,2,field);assert.deepEqual(h.shown,['Source A'],field);
    h.pending[1]({text:'Revalidated source A'});await new Promise(setImmediate);h.scan();assert.deepEqual(h.shown,['Source A','Revalidated source A']);
  }
});
