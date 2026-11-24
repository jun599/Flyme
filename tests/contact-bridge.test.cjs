'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {ContactBridge}=require('../src/contact-bridge.cjs');
function harness() {
  const ipcMain=new EventEmitter(),handlers=new Map(),calls=[];ipcMain.handle=(name,callback)=>handlers.set(name,callback);
  const contents=new EventEmitter();contents.mainFrame={url:'https://web.whatsapp.com/'};contents.isDestroyed=()=>false;
  const record={id:'window-a',view:{webContents:contents}},views=new Map([[record.id,record]]),event={sender:contents,senderFrame:contents.mainFrame};
  let platform='whatsapp',readOnly=false,selectedId=record.id;
  const blank={nickName:'',remarks:'',sex:0,national:'',mail:'',label:''};
  const store={read(scope){calls.push({action:'read',scope:structuredClone(scope)});return{info:{...blank},records:[]};},list(scope,peerIds,visibleAliases){calls.push({action:'list',scope:structuredClone(scope),peerIds:[...peerIds],visibleAliases:structuredClone(visibleAliases)});return Object.fromEntries(peerIds.map(peerId=>[peerId,{nickName:'',remarks:''}]));},tags(){return['一般','重要','核心'];},saveField(scope,field,value){calls.push({action:'save',scope:structuredClone(scope),field,value});return{info:{...blank,[field]:value},records:[]};},addFollow(scope,text){calls.push({action:'add',scope:structuredClone(scope),text});return{info:{...blank},records:[]};}};
  const bridge=new ContactBridge({ipcMain,views,getAccount:()=>({platform}),isReadOnly:()=>readOnly,getSelectedId:()=>selectedId,store});bridge.register(record);
  const base={pageToken:'page-token-a',revision:1,ownerId:'10001@c.us',peerId:'20001@lid'},context={...base,aliases:['20001@lid','30001@c.us'],visiblePeerIds:['20001@lid','20002@lid'],visibleAliases:{'20001@lid':['20001@lid','30001@c.us'],'20002@lid':['20002@lid']},profile:{phone:'+30001',nickName:'平台名'}};
  const emit=(name,payload,sender=event)=>ipcMain.emit('free:contacts:'+name,sender,payload);
  const ready=()=>{emit('ready',base);emit('context',context);};ready();
  return{bridge,calls,event,contents,record,views,base,context,emit,ready,invoke:(payload={},sender=event)=>handlers.get('free:contacts:invoke')(sender,{...base,action:'read-current',...payload}),setPlatform:value=>platform=value,setReadOnly:value=>readOnly=value,select:value=>selectedId=value};
}
test('取消导航恢复联系人新授权；旧token、旧challenge和跨frame仍不能写入',()=>{
  const h=harness(),sent=[];h.contents.isLoading=()=>false;h.contents.send=(channel,payload)=>sent.push({channel,payload});
  h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});assert.throws(()=>h.invoke());
  h.contents.emit('did-stop-loading');assert.equal(sent.length,1);const request=sent[0];assert.equal(request.channel,'free:contacts:resume');assert.equal(request.payload.pageToken,h.base.pageToken);
  h.contents.emit('did-stop-loading');assert.equal(sent.length,1);
  h.emit('ready',{pageToken:h.base.pageToken});assert.equal(h.bridge.registrations.get(h.record).pageToken,'');
  h.emit('ready',{pageToken:'public-renewed-contacts',resumeChallenge:'wrong-challenge'});h.emit('context',{...h.context,pageToken:'public-renewed-contacts'});assert.throws(()=>h.invoke({pageToken:'public-renewed-contacts'}));
  h.emit('ready',{pageToken:'public-renewed-contacts',resumeChallenge:request.payload.challenge});h.emit('context',{...h.context,pageToken:'public-renewed-contacts',revision:2});
  h.emit('ready',{pageToken:h.base.pageToken});assert.equal(h.bridge.registrations.get(h.record).pageToken,'public-renewed-contacts');
  assert.throws(()=>h.invoke());h.invoke({pageToken:'public-renewed-contacts',revision:2,action:'save-field',field:'remarks',value:'public note'});assert.equal(h.calls.at(-1).value,'public note');
  h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});h.emit('ready',{pageToken:'public-late-contacts',resumeChallenge:request.payload.challenge});assert.equal(h.bridge.registrations.get(h.record).pageToken,'');
  h.contents.mainFrame={url:'https://web.whatsapp.com/'};h.contents.emit('did-stop-loading');assert.equal(sent.length,1);
});
test('联系人能力只访问已报告owner/currentpeer，额外scope字段不能改写保存对象',()=>{
  const h=harness();h.invoke({action:'save-field',field:'remarks',value:'本地备注',scope:{ownerId:'99999@c.us',peerId:'99999@c.us'}});
  const call=h.calls.at(-1);assert.equal(call.action,'save');assert.deepEqual(call.scope,{app:'whatsapp',ownerId:'10001@c.us',peerId:'20001@lid',aliases:['20001@lid','30001@c.us']});
  assert.throws(()=>h.invoke({ownerId:'99999@c.us',action:'save-field',field:'remarks',value:'x'}));
});
test('列表读取和内联备注只限当前revision的可见白名单',()=>{
  const h=harness(),visible=h.invoke({action:'read-visible',targetPeerId:'99999@lid'});assert.deepEqual(Object.keys(visible),['20001@lid','20002@lid']);
  assert.equal(h.calls[0].action,'list');assert.deepEqual(h.calls[0].peerIds,h.context.visiblePeerIds);assert.deepEqual(h.calls[0].visibleAliases,h.context.visibleAliases);
  h.invoke({action:'save-visible-remarks',targetPeerId:'20002@lid',value:'备注'});assert.equal(h.calls.at(-1).scope.peerId,'20002@lid');
  const count=h.calls.length;assert.throws(()=>h.invoke({action:'save-visible-remarks',targetPeerId:'99999@lid',value:'越界'}));assert.equal(h.calls.length,count);
  h.emit('context',{...h.context,revision:2,visiblePeerIds:['20001@lid'],visibleAliases:{'20001@lid':['20001@lid','30001@c.us']}});
  assert.throws(()=>h.invoke({action:'save-visible-remarks',targetPeerId:'20002@lid',value:'旧页面'}));
  assert.throws(()=>h.invoke({revision:2,action:'save-visible-remarks',targetPeerId:'20002@lid',value:'已离开列表'}));
});
test('旧token/revision/owner/peer和非选中窗口不能修改资料',()=>{
  const h=harness();for(const change of [{pageToken:'old-page-token'},{revision:0},{ownerId:'10002@c.us'},{peerId:'20002@lid'}])assert.throws(()=>h.invoke({...change,action:'save-field',field:'remarks',value:'x'}));
  h.select('another-window');assert.throws(()=>h.invoke({action:'save-field',field:'remarks',value:'x'}));assert.throws(()=>h.invoke({action:'save-visible-remarks',targetPeerId:'20001@lid',value:'x'}));assert.equal(h.calls.length,0);
  h.select(h.record.id);h.emit('context',{...h.context,revision:2,ownerId:'10002@c.us'});assert.throws(()=>h.invoke({revision:2,action:'save-field',field:'remarks',value:'旧owner'}));
});
test('只读、纯净版、非主frame、外部来源与未注册窗口均不开放读写',()=>{
  const h=harness();h.setReadOnly(true);assert.throws(()=>h.invoke());h.setReadOnly(false);h.setPlatform('whatsapp-pure');assert.throws(()=>h.invoke());h.setPlatform('whatsapp');
  assert.throws(()=>h.invoke({}, {...h.event,senderFrame:{url:'https://web.whatsapp.com/'}}));
  h.contents.mainFrame.url='https://web.whatsapp.com.evil.test/';assert.throws(()=>h.invoke());h.contents.mainFrame.url='https://web.whatsapp.com/';
  h.views.clear();assert.throws(()=>h.invoke());assert.equal(h.calls.length,0);
});
test('重新导航使旧能力失效；同文档导航保留context，坏的alias报告关闭能力',()=>{
  const h=harness();h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:true});h.invoke();
  h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});assert.throws(()=>h.invoke());h.ready();
  h.emit('context',{...h.context,revision:2,aliases:['30001@c.us','30002@c.us']});assert.throws(()=>h.invoke({revision:2}));
});
