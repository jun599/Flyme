'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {proxyConfig}=require('../src/core.cjs');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
function harness(){
  const calls=[],dialogs=[],released=[];
  const previous={enabled:true,server:'http://proxy.invalid:8080',username:'public-user',passwordEncrypted:'encrypted:retained'};
  const scope={readOnlyInspection:false,quitting:false,proxyConfig,encode:value=>'encrypted:'+value,win:{},accountById:id=>{if(id!=='public-account')throw Error('账号不存在');return{proxy:previous};},beginNativeModal:()=>{released.push('begin');return()=>released.push('end');},dialog:{showMessageBox:async(_win,options)=>{dialogs.push(options);return{response:scope.choice};}},choice:0,proxyInspector:{inspect:async(proxy,options)=>{calls.push({proxy,options});if(scope.failure)throw Error(scope.failure);return{ok:true,ip:'203.0.113.9',country:'Public fixture',countryCode:'US',latencyMs:4,provider:'myip.com'};},cancel:requestId=>calls.push({cancelled:requestId})}};
  const start=source.indexOf('  checkProxyAvailable:async input=>{'),end=source.indexOf('  copyText:',start);assert.ok(start>0&&end>start);vm.runInNewContext('this.actions={'+source.slice(start,end)+'};',scope);
  return {scope,calls,dialogs,released,previous};
}
test('实际main检测保留同址密码、加密新密码，返回IP/国家且不写账号配置',async()=>{
  const h=harness(),proxy={enabled:true,server:h.previous.server,username:'public-user',password:''};
  const result=await h.scope.actions.checkProxyAvailable({accountId:'public-account',proxy,requestId:'public-check-one'});assert.equal(result.ok,true);assert.equal(h.calls[0].proxy.passwordEncrypted,'encrypted:retained');assert.equal(h.calls[0].options.requestId,'public-check-one');assert.equal(h.dialogs[0].title,'代理检测成功');assert.match(h.dialogs[0].detail,/203\.0\.113\.9/);assert.deepEqual(h.released,['begin','end']);assert.equal(h.previous.passwordEncrypted,'encrypted:retained');
  await h.scope.actions.checkProxyAvailable({proxy:{...proxy,server:'http://other.invalid:8080',password:'public-new'},requestId:'public-check-two'});assert.equal(h.calls[1].proxy.passwordEncrypted,'encrypted:public-new');
});
test('失败仅用户明确继续才允许返回continueSaving，取消检测不弹失败窗',async()=>{
  const proxy={enabled:true,server:'http://proxy.invalid:8080',username:'',password:''};
  for(const choice of [0,1]){const h=harness();h.scope.failure='代理检测失败';h.scope.choice=choice;const r=await h.scope.actions.checkProxyAvailable({proxy});assert.equal(r.ok,false);assert.equal(r.continueSaving,choice===1);assert.equal(h.dialogs[0].cancelId,0);assert.equal(h.dialogs[0].defaultId,0);assert.deepEqual(h.released,['begin','end']);}
  const h=harness();h.scope.failure='代理检测已取消';const r=await h.scope.actions.checkProxyAvailable({proxy});assert.equal(r.continueSaving,false);assert.equal(h.dialogs.length,0);
});
test('只读、退出、任意端点和非法参数均不探测；取消只转交固定requestId',async()=>{
  const proxy={enabled:true,server:'http://proxy.invalid:8080',username:'',password:''};
  for(const input of [null,[],{proxy,url:'http://untrusted.invalid'},{proxy:{...proxy,enabled:false}},{proxy:{...proxy,server:'file:///private'}},{proxy,accountId:'missing'}]){const h=harness();await assert.rejects(h.scope.actions.checkProxyAvailable(input));assert.equal(h.calls.length,0);}
  for(const key of ['readOnlyInspection','quitting']){const h=harness();h.scope[key]=true;await assert.rejects(h.scope.actions.checkProxyAvailable({proxy}));assert.equal(h.calls.length,0);}
  const h=harness();assert.equal(h.scope.actions.cancelProxyCheck({requestId:'only-this-probe'}).ok,true);assert.deepEqual(h.calls,[{cancelled:'only-this-probe'}]);
});
