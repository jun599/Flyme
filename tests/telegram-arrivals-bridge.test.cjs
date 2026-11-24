'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {ChatBridge}=require('../src/chat-bridge.cjs');
function fixture(t,platform='telegram-k'){
  const ipc=new EventEmitter();ipc.handle=()=>{};
  const contents=new EventEmitter();contents.mainFrame={url:'https://web.telegram.org/'+(platform==='telegram-k'?'k':'a')+'/'};contents.isDestroyed=()=>false;contents.send=()=>{};
  const account={id:'public-tg-account',platform,isOff:false,translation:{}},record={id:account.id,view:{webContents:contents}},views=new Map([[record.id,record]]),events=[],settings={readOnlyInspection:false};
  const bridge=new ChatBridge({ipcMain:ipc,views,getAccount:()=>account,getService:()=>({provider:'google'}),getTranslation:()=>({incoming:false,outgoing:false}),getSettings:()=>settings,report:()=>{},send:()=>{},onUnreadRefresh:record=>events.push(record.id)});
  t.after(async()=>{bridge.close();await bridge.closeCaches();});
  const event={sender:contents,senderFrame:contents.mainFrame};
  ipc.emit('free:chat:ready',event,{pageToken:'public-tg-page-token'});
  const payload=revision=>({pageToken:record.pageToken,configRevision:record.chatConfigRevision,source:'telegram-native',state:'ready',reason:'',revision});
  const emit=(value,eventOverride=event)=>ipc.emit('free:chat:telegram-arrival',eventOverride,value);
  return {bridge,account,record,views,contents,settings,events,event,ipc,payload,emit};
}

test('TG K/A 页面刷新版本只触发未读重读，不生成消息计数',t=>{
 for(const platform of ['telegram-k','telegram-z']){const h=fixture(t,platform);h.emit(h.payload(1));h.emit(h.payload(1));h.emit(h.payload(20));assert.equal(h.events.length,2);assert.equal(h.record.telegramUnreadRevision,20);assert.equal(h.record.telegramActivity.state,'ready');}
});
test('TG 刷新保留账号/frame/token/config/origin校验，拒绝旧版本和旧计数协议',t=>{
 const h=fixture(t),base=h.payload(1);
 for(const patch of [{pageToken:'old-page-token'},{configRevision:0},{source:'whatsapp-native'},{revision:-1},{revision:1.2},{body:'forbidden'},{sequence:1},{reason:'anything'},{state:'ready',reason:'sync-pending'}])h.emit({...base,...patch});
 h.emit(base,{...h.event,senderFrame:{url:'https://web.telegram.org/k/'}});h.contents.mainFrame.url='https://web.telegram.org/a/';h.emit(base);h.contents.mainFrame.url='https://web.telegram.org/k/';h.account.isOff=true;h.emit(base);h.account.isOff=false;h.settings.readOnlyInspection=true;h.emit(base);h.settings.readOnlyInspection=false;
 assert.equal(h.events.length,0);h.emit(base);assert.equal(h.events.length,1);h.emit(h.payload(0));assert.equal(h.events.length,1);
});
test('TG 聊天和配置切换保留刷新版本，页面换代使旧包失效',t=>{
 const h=fixture(t);h.emit(h.payload(1));const old=h.payload(3);h.bridge.configure(h.record);h.emit(old);assert.equal(h.events.length,1);h.emit(h.payload(3));assert.equal(h.events.length,2);
 h.ipc.emit('free:chat:ready',h.event,{pageToken:h.record.pageToken});h.emit(h.payload(3));assert.equal(h.events.length,2);
 h.bridge.beginNavigation(h.record);h.emit(old);assert.equal(h.events.length,2);assert.equal(h.record.telegramUnreadRevision,0);
 h.ipc.emit('free:chat:ready',h.event,{pageToken:'public-next-tg-page'});h.emit(h.payload(1));assert.equal(h.events.length,3);
});
