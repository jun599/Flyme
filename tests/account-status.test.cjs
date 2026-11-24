'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const model=require('../src/account-status.cjs');
const {resolveAccountStatus:resolve,presentAccountStatus:present}=model;
const ready={viewExists:true,pageReady:true,pageReadySource:'application-ui'};
test('WA 单次扫码标记、加载中或与原生连接矛盾时暂缓确认，原生解除配对和持续扫码才提示登录',()=>{
  const pairing=(state,nativeState,loading=false)=>resolve({viewExists:true,loading,connection:{state,source:'platform-ui'},nativeConnection:nativeState&&{state:nativeState,source:'platform-native'}});
  for(const result of [pairing('pairing-observed'),pairing('login-required','connected'),pairing('login-required',undefined,true)]){
    assert.equal(result.state,'confirming-login');assert.equal(result.label,'正在确认登录状态');assert.equal(result.connected,null);
  }
  assert.equal(pairing('pairing-observed','login-required',true).state,'login-required');
  assert.equal(pairing('login-required').state,'login-required');
  assert.equal(pairing('pairing-observed','offline').state,'offline');
});
test('关闭、未开、加载、错误均独立于选中态，不能假称已连接',()=>{
  for(const [input,state]of [[{},'dormant'],[{isOff:true,...ready},'closed'],[{...ready,loading:true},'loading'],[{...ready,error:'private URL/key must not leak'},'error']]){
    const status=resolve(input);assert.equal(status.state,state);assert.equal(status.tone,'neutral');assert.notEqual(status.connected,true);assert.equal(present(status,false).className,'account-not-running');assert.equal(present(status,true).className,'account-not-running');assert.doesNotMatch(status.label,/private|URL|key/);
  }
});
test('健康view仍须明确应用ready证据，load停止、document ready、选择器匹配和未读模型不推为正常',()=>{
  for(const input of [{viewExists:true,loading:false},{viewExists:true,chatStatus:{canRead:true,canCompose:true}},{viewExists:true,unread:{state:'ready',count:1}},{...ready,pageReadySource:'document-ready'},{...ready,pageReadySource:'selector-matched'},{...ready,pageReady:false}]){
    const status=resolve(input);assert.equal(status.state,'unknown');assert.equal(status.tone,'neutral');assert.equal(status.running,true);assert.equal(status.connected,null);
  }
});
test('经验证应用界面就绪可正常着色，但明确平台连接未验证，当前与后台只改呈现',()=>{
  for(const pageReadySource of ['application-ui','chat-adapter','local-demo']){
    const status=resolve({...ready,pageReadySource});assert.equal(status.state,'running');assert.equal(status.connected,null);assert.equal(status.source,pageReadySource);assert.match(status.label,/平台连接未验证/);assert.equal(present(status).className,'account-running');assert.equal(present(status,true).className,'account-running-current');assert.match(present(status,true).label,/当前窗口/);assert.match(present(status).label,/后台/);assert.equal(status.tone,'normal');
  }
});
test('明确断连/登录覆盖旧ready，网络online或页面成功不能冒充服务器已连接',()=>{
  for(const source of ['platform-native','platform-ui','browser-network']){
    const offline=resolve({...ready,connection:{state:'offline',source}});assert.equal(offline.state,'offline');assert.equal(offline.connected,false);assert.equal(offline.tone,'neutral');
  }
  for(const source of ['platform-native','platform-ui'])assert.equal(resolve({...ready,connection:{state:'login-required',source}}).state,'login-required');
  for(const source of ['platform-ui','browser-network','untrusted','']){
    const status=resolve({viewExists:true,connection:{state:'connected',source}});assert.equal(status.state,'unknown');assert.equal(status.connected,null);assert.equal(status.tone,'neutral');
  }
});
test('仅可信原生连接证据叫已连接，导航加载及本地关闭错误仍优先',()=>{
  const connection={state:'connected',source:'platform-native'},status=resolve({viewExists:true,connection});assert.equal(status.state,'connected');assert.equal(status.connected,true);assert.equal(status.label,'已连接');assert.equal(status.tone,'normal');
  assert.equal(resolve({...ready,connection,loading:true}).state,'loading');assert.equal(resolve({...ready,connection,isOff:true}).state,'closed');assert.equal(resolve({...ready,connection,error:'offline'}).state,'error');
});
test('输入仅固定字段，拒绝无效类型，异常结构与未知来源保持待确认',()=>{
  for(const input of [null,1,'status',[]])assert.throws(()=>resolve(input),/必须为对象/);
  assert.throws(()=>present(null),/结果无效/);assert.equal(Object.isFrozen(resolve(ready)),true);assert.equal(Object.isFrozen(present(resolve(ready))),true);
  for(const connection of [null,[],{state:'totally-new',source:'platform-native'},{state:'connected',source:'constructor'}])assert.equal(resolve({viewExists:true,connection}).state,'unknown');
  assert.equal(resolve({viewExists:true,connection:{state:'login-required',source:'browser-network'}}).state,'unknown');
});
test('浏览器与CommonJS载入同一纯模型，未知平台不暗含专用DOM或服务调用',()=>{
  const context=vm.createContext({});vm.runInContext(fs.readFileSync(require.resolve('../src/renderer/account-status.js'),'utf8'),context);const browser=context.FreeAccountStatus;
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z','custom','future-platform']){
    const input={...ready,platform};assert.deepEqual(JSON.parse(JSON.stringify(browser.resolveAccountStatus(input))),resolve(input));
  }
  assert.equal(Object.isFrozen(browser),true);assert.equal(require('../src/renderer/account-status.js'),model);
});
