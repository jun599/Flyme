'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {ChatBridge}=require('../src/chat-bridge.cjs');
function fixture(t,platform='telegram-k'){
  const ipc=new EventEmitter();ipc.handle=()=>{};
  const contents=new EventEmitter();contents.mainFrame={url:'https://web.telegram.org/'+(platform==='telegram-k'?'k':'a')+'/'};contents.isDestroyed=()=>false;contents.send=()=>{};
  const account={id:'public-tg-account',platform,isOff:false,translation:{}},record={id:account.id,view:{webContents:contents}},views=new Map([[record.id,record]]),events=[],settings={readOnlyInspection:false};
  const bridge=new ChatBridge({ipcMain:ipc,views,getAccount:()=>account,getService:()=>({provider:'google'}),getTranslation:()=>({incoming:false,outgoing:false}),getSettings:()=>settings,report:()=>{},send:()=>{},onMessage:(_record,event)=>events.push(event)});
  t.after(async()=>{bridge.close();await bridge.closeCaches();});
  const event={sender:contents,senderFrame:contents.mainFrame};
  ipc.emit('free:chat:ready',event,{pageToken:'public-tg-page-token'});
  const payload=(sequence,audibleSequence=sequence)=>({pageToken:record.pageToken,configRevision:record.chatConfigRevision,source:'telegram-native',state:'ready',reason:'',sequence,audibleSequence});
  const emit=(value,eventOverride=event)=>ipc.emit('free:chat:telegram-arrival',eventOverride,value);
  return {bridge,account,record,views,contents,settings,events,event,ipc,payload,emit};
}
test('TGK/Z无当前聊天上下文接native累计到达；快照重传/DOM同消息不重响，合并声音按audible增量',async t=>{
  for(const platform of ['telegram-k','telegram-z']){
    const h=fixture(t,platform);assert.equal(h.record.context,null);h.emit(h.payload(1));h.emit(h.payload(1));h.emit(h.payload(3,1));h.emit(h.payload(5,2));
    assert.deepEqual(h.events,[{source:'telegram-native',sequence:1,count:1,silent:false},{source:'telegram-native',sequence:3,count:2,silent:true},{source:'telegram-native',sequence:5,count:2,silent:false}]);
    h.record.context={conversationKey:'public-conversation',conversationId:'1002'};h.ipc.emit('free:chat:new-message',h.event,{conversationKey:'public-conversation',conversationId:'1002'});assert.equal(h.events.length,3);
  }
});
test('TG账号/来源/frame/token/revision及精确计数字段受控，未读不冒充到达',t=>{
  const h=fixture(t);const base=h.payload(1);
  for(const patch of [{pageToken:'old-public-token'},{configRevision:0},{source:'whatsapp-native'},{sequence:-1},{sequence:1.2},{audibleSequence:2},{body:'forbidden'},{reason:'anything'},{state:'ready',reason:'sync-pending'}])h.emit({...base,...patch});
  h.emit(base,{...h.event,senderFrame:{url:'https://web.telegram.org/k/'}});h.contents.mainFrame.url='https://web.telegram.org/a/';h.emit(base);h.contents.mainFrame.url='https://web.telegram.org/k/';h.account.isOff=true;h.emit(base);h.account.isOff=false;h.settings.readOnlyInspection=true;h.emit(base);h.settings.readOnlyInspection=false;
  assert.deepEqual(h.events,[]);h.emit(base);assert.equal(h.events.length,1);
  h.emit(h.payload(0,0));h.emit(h.payload(1,0));h.emit(h.payload(1,1));assert.equal(h.events.length,1);
});
test('TG普通配置/切换聊天不清累计序号；旧revision拒绝后新revision重发可补齐，同页迟到/导航已失效',t=>{
  const h=fixture(t);h.emit(h.payload(1));const old=h.payload(3,2);h.bridge.configure(h.record);h.emit(old);assert.equal(h.events.length,1);h.emit(h.payload(3,2));assert.equal(h.events.at(-1).count,2);
  h.ipc.emit('free:chat:ready',h.event,{pageToken:h.record.pageToken});h.emit(h.payload(3,2));assert.equal(h.events.length,2,'same-document ready retransmit cannot replay arrivals');
  h.bridge.beginNavigation(h.record);h.emit(old);assert.equal(h.events.length,2);assert.equal(h.record.telegramArrivalSequence,0);
  h.ipc.emit('free:chat:ready',h.event,{pageToken:'public-next-tg-page'});h.emit(h.payload(1));assert.equal(h.events.length,3);assert.equal(h.events.at(-1).count,1);
});

test('TG启动等待与精确模块故障能穿过固定白名单，状态快照不伪造新消息，恢复序号仍去重',t=>{
  for(const platform of ['telegram-k','telegram-z']){
    const h=fixture(t,platform);
    for(const [state,reason]of [['waiting','reader-loading'],['waiting','native-initializing'],['waiting','module-loading'],['unavailable','reader-unavailable'],['unavailable','module-not-declared'],['unavailable','module-load-failed'],['unavailable','context-contract-unavailable']]){
      h.emit({...h.payload(0),state,reason});assert.equal(h.record.telegramActivity.state,state);assert.equal(h.record.telegramActivity.reason,reason);assert.deepEqual(h.events,[]);
    }
    h.emit(h.payload(0));assert.equal(h.record.telegramActivity.state,'ready');h.emit(h.payload(1));h.emit(h.payload(1));assert.equal(h.events.length,1);
  }
});
