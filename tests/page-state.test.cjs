'use strict';
const fs=require('node:fs'),vm=require('node:vm'),test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {ChatBridge}=require('../src/chat-bridge.cjs');
const source=fs.readFileSync(require.resolve('../src/chat-preload.cjs'),'utf8');
function guest({adapterName='whatsapp',offline=false,pane=false,qr=false,chat=false,inspection=false}={}){
  const sent=[],element={isConnected:true,getClientRects:()=>[{}]};for(const key of ['textContent','innerText','value'])Object.defineProperty(element,key,{get:()=>assert.fail('No private content read')});
  const scope={stopped:false,pageToken:'public-page-token',inspectionOnly:()=>inspection,metadataAllowed:()=>!inspection,adapterName,adapter:{readRoot:'#messages'},navigator:{onLine:!offline},find:selector=>selector==='#pane-side'&&pane||selector==='[data-testid="qrcode"], [data-ref] canvas'&&qr||selector==='#messages'&&chat?element:null,composer:()=>chat?element:null,getComputedStyle:()=>({visibility:'visible'}),send:(channel,payload)=>sent.push({channel,payload})};
  const begin=source.indexOf("let lastPageState='';"),end=source.indexOf('function status()',begin);assert.ok(begin>0&&end>begin);vm.runInNewContext(source.slice(begin,end)+';publishPageState();publishPageState();',scope);return JSON.parse(JSON.stringify(sent));
}
test('两种WA主页运行/等待扫码/浏览器离线为只读元数据，重复状态只发一次',()=>{
  for(const adapterName of ['whatsapp','whatsapp-pure']){
    const ready=guest({adapterName,pane:true});assert.equal(ready.length,1);assert.equal(ready[0].payload.pageReady,true);assert.equal(ready[0].payload.pageReadySource,'application-ui');assert.equal(ready[0].payload.connection.state,'unknown');
    assert.equal(guest({adapterName,qr:true})[0].payload.connection.state,'login-required');assert.equal(guest({adapterName,pane:true,offline:true})[0].payload.connection.state,'offline');
  }
});
test('聊天适配/离线演示须有可见界面，未知文档不推为连接；检查模式不读',()=>{
  assert.equal(guest({adapterName:'demo',chat:true})[0].payload.pageReadySource,'local-demo');assert.equal(guest({adapterName:'telegram-k',chat:true})[0].payload.pageReadySource,'chat-adapter');assert.equal(guest({})[0].payload.pageReady,false);assert.deepEqual(guest({inspection:true,pane:true}),[]);
});
function host(platform='whatsapp',url='https://web.whatsapp.com/'){
  const ipcMain=new EventEmitter();ipcMain.handle=()=>{};const frame={url},contents={mainFrame:frame,isDestroyed:()=>false,send(){}},record={id:'a',pageToken:'public-page-token',view:{webContents:contents}},reports=[];
  const bridge=new ChatBridge({ipcMain,views:new Map([['a',record]]),getAccount:()=>({id:'a',platform,translation:{}}),getService:()=>({provider:'none'}),getSelectedId:()=>null,translate:()=>assert.fail('No API'),send(){},report:r=>reports.push(r.pageState)});
  return{bridge,record,reports,emit:payload=>ipcMain.emit('free:chat:page-state',{sender:contents,senderFrame:frame},{pageToken:record.pageToken,pageReady:true,pageReadySource:'application-ui',connection:{state:'unknown',source:'browser-network'},...payload})};
}
test('状态IPC仅可信主frame/当前页面，导航失效，不能注入已连接或正文',()=>{
  const h=host();h.emit({});h.emit({});assert.equal(h.reports.length,1);assert.equal(h.record.pageState.pageReady,true);
  for(const bad of [{pageToken:'old-token'},{body:'private'},{pageReady:1},{connection:{state:'connected',source:'platform-native'}},{connection:{state:'offline',source:'browser-network',secret:'bad'}}])h.emit(bad);assert.equal(h.reports.length,1);
  h.bridge.beginNavigation(h.record);assert.equal(h.record.pageState,null);h.emit({pageToken:'public-page-token'});assert.equal(h.reports.length,1);h.bridge.close();
});
test('平台原点和ready来源不串用，源不明保持未知',()=>{
  for(const h of [host('custom'),host('whatsapp','https://example.test/'),host('demo','file:///public/demo.html')]){h.emit({});assert.equal(h.reports.length,0);h.bridge.close();}
  const demo=host('demo','file:///public/demo.html');demo.emit({pageReadySource:'local-demo'});assert.equal(demo.reports.length,1);demo.bridge.close();
});
