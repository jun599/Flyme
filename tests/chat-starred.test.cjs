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
test('普通历史不触发收藏布局查询；收藏候选仍每次读取原生标记和可见性',()=>{
  let layouts=0;const rows=Array.from({length:240},(_,index)=>row('HISTORY-'+index,'15550000001@lid',false));
  for(const item of rows)item.getClientRects=()=>{layouts++;return[{}];};
  const h=readerHarness(rows);assert.deepEqual(h.read(),[]);assert.equal(layouts,0);
  rows[12].model.__x_star=true;assert.equal(h.read().length,1);assert.equal(layouts,1);
  rows[12].getClientRects=()=>{layouts++;return[];};assert.deepEqual(h.read(),[]);assert.equal(layouts,2);
  rows[12].model.__x_star=false;assert.deepEqual(h.read(),[]);assert.equal(layouts,2);
});
function starredGuest(){
  const a=row('STAR-A','15550000001@lid');let text='Public starred message';
  const element={nodeType:1,isConnected:true,getClientRects:()=>[{}],closest:selector=>selector.includes('[data-id]')?a:null,contains:()=>false,compareDocumentPosition:()=>0,cloneNode:()=>({textContent:text,querySelectorAll:()=>[]})};
  Object.assign(a,{nodeType:1,matches:selector=>selector==='[data-id][data-testid]',closest:selector=>selector.includes('[data-id]')?a:null,contains:other=>other===element});
  a.querySelectorAll=selector=>selector==='[data-id][data-testid]'?[]:[element];
  const page=vm.createContext({document:{querySelectorAll:selector=>selector==='[data-id][data-testid]'?[a]:[]},location:{origin:'https://web.whatsapp.com'}});
  const requests=[],pending=[],sent=[],shown=[],ipcCallbacks=new Map();
  const document={readyState:'loading',addEventListener(){},querySelectorAll:selector=>selector==='[data-id][data-testid]'?[a]:[]};
  const ipcRenderer={on:(name,fn)=>ipcCallbacks.set(name,fn),send:(channel,payload)=>sent.push({channel,payload}),invoke:(channel,payload)=>{requests.push({channel,payload});return new Promise((resolve,reject)=>pending.push(Object.assign(resolve,{reject})));}};
  const ctx=vm.createContext({document,Node:{DOCUMENT_POSITION_FOLLOWING:4},window:{addEventListener(){}},location:{href:'https://web.whatsapp.com/',origin:'https://web.whatsapp.com'},crypto:{randomUUID:()=> 'starred-guest-page'},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){},console,require:name=>{assert.equal(name,'electron');return{ipcRenderer,contextBridge:{executeInMainWorld({func}){return vm.runInContext('('+func.toString()+')()',page);}}};},shown});
  vm.runInContext(source,ctx);vm.runInContext("config={platform:'whatsapp',settings:{readOnlyInspection:false,historyTranslation:false},translation:{incoming:true,outgoing:true},conversationKey:'',configRevision:1};adapterName='whatsapp';adapter=adapters.whatsapp;status=()=>{};renderDoubleInput=()=>{};publishWhatsAppUnread=()=>{};checkPending=()=>{};showTranslation=(element,record)=>{if(record.fixtureRendered===record.result&&record.node?.isConnected)return;record.fixtureRendered=record.result;record.node={isConnected:true,remove(){this.isConnected=false;}};shown.push(record.result);};",ctx);
  ctx.fixtureRow=a;ctx.fixtureElement=element;
  return{a,element,requests,pending,sent,shown,setText:value=>{text=value;},run:code=>vm.runInContext(code,ctx),scan:(incremental=false)=>vm.runInContext('scan('+incremental+')',ctx)};
}

test('稳定收藏不使空dirty扫描全读正文，收藏行改文仍通过作用域读取',()=>{
  const h=starredGuest();h.scan();
  h.run('const originalBody=whatsappMessageContent;let bodyReads=0;whatsappMessageContent=element=>{bodyReads++;return originalBody(element);};');
  h.scan(true);assert.equal(h.run('bodyReads'),0);assert.equal(h.requests.length,1);
  h.setText('Changed public starred body');h.run('dirtyMessageScopes.add(fixtureRow)');h.scan(true);
  assert.equal(h.run('bodyReads'),1);assert.equal(h.requests.length,2);assert.equal(h.requests[1].payload.text,'Changed public starred body');
});

test('无DOM事件的增星取消星仍重新发现；先由独立身份读取发现变化也不能丢掉扫描标记',async()=>{
  const h=starredGuest();h.a.model.__x_star=false;h.scan();assert.equal(h.requests.length,0);
  h.a.model.__x_star=true;h.run('refreshContext()');h.scan(true);
  assert.equal(h.requests.length,1);assert.equal(h.run('scannedMessageElements.length'),1);
  h.a.model.__x_star=false;h.scan(true);assert.equal(h.run('scannedMessageElements.length'),0);assert.equal(h.run('whatsappStarredDirections.size'),0);
  h.pending[0]({text:'Unstarred stale result'});await new Promise(setImmediate);h.scan(true);assert.deepEqual(h.shown,[]);assert.equal(h.requests.length,1);
  h.a.model.__x_star=true;h.scan(true);assert.equal(h.run('scannedMessageElements.length'),1);assert.equal(h.requests.length,2,'Explicitly starring again re-evaluates the newly eligible message');
  h.scan(true);assert.equal(h.requests.length,2,'The new eligibility is requested once');
});

test('增量扫描也重新验证原生收藏来源和方向，同一DOM短id不能显示旧结果',async()=>{
  for(const change of ['remote','direction']){
    const h=starredGuest();h.scan();
    if(change==='remote')h.a.model.__x_id.remote._serialized='15550000002@lid';else h.a.model.__x_id.fromMe=true;
    h.pending[0]({text:'Late stale identity'});await new Promise(setImmediate);h.scan(true);
    assert.deepEqual(h.shown,[]);assert.equal(h.requests.length,2);
    assert.equal(h.requests[1].payload.sourceConversationId,change==='remote'?'15550000002@lid':'15550000001@lid');
    assert.equal(h.requests[1].payload.direction,change==='direction'?'self':'incoming');
    h.pending[1]({text:'Revalidated identity'});await new Promise(setImmediate);h.scan(true);
    assert.deepEqual(h.shown,['Revalidated identity']);
  }
});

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
