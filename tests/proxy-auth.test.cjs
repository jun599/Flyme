'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {getProxyCredentials}=require('../src/proxy-auth.cjs');

const credentials={enabled:true,server:'http://configured-proxy.test:8081',username:'fixture-user',passwordEncrypted:'fixture-cipher'};
const challenge={isProxy:true,host:'configured-proxy.test',port:8081};
function attempt({proxy={...credentials},configuredProxy={...credentials},authInfo={...challenge},isCurrent=true}={},decodeError) {
  let decryptions=0;
  const result=()=>getProxyCredentials({proxy,configuredProxy,authInfo,isCurrent},cipher=>{decryptions++;assert.equal(cipher,'fixture-cipher');if(decodeError)throw decodeError;return 'fixture-secret';});
  return {result,decryptions:()=>decryptions};
}

test('只向启用且实际配置匹配的HTTP代理认证挑战解密凭据',()=>{
  const probe=attempt();assert.deepEqual(probe.result(),{username:'fixture-user',password:'fixture-secret'});assert.equal(probe.decryptions(),1);
});

test('关闭代理、系统代理或错误主机端口不解密、不返回保存凭据',()=>{
  for(const input of [
    {proxy:{...credentials,enabled:false},configuredProxy:{...credentials,enabled:false}},
    {authInfo:{isProxy:true,host:'system-proxy.test',port:3128}},
    {authInfo:{...challenge,host:'other-proxy.test'}},
    {authInfo:{...challenge,port:8082}},
    {authInfo:{...challenge,isProxy:false}},
    {authInfo:{...challenge,port:'8081'}},
    {authInfo:{...challenge,host:'configured-proxy.test@other.test'}},
    {authInfo:{...challenge,host:'http://configured-proxy.test'}},
    {authInfo:{...challenge,host:' configured-proxy.test'}},
    {authInfo:null},
    {isCurrent:false}
  ]){const probe=attempt(input);assert.equal(probe.result(),null);assert.equal(probe.decryptions(),0);}
});

test('旧网页或生效配置快照不匹配时不使用新密码响应迟到挑战',()=>{
  for(const patch of [{server:'http://other-proxy.test:8081'},{username:'new-user'},{passwordEncrypted:'changed-cipher'},{enabled:false}]) {
    const probe=attempt({configuredProxy:{...credentials,...patch}});assert.equal(probe.result(),null);assert.equal(probe.decryptions(),0);
  }
  const missing=attempt({configuredProxy:null});assert.equal(missing.result(),null);assert.equal(missing.decryptions(),0);
});

test('HTTP(S)默认端口、大小写、IDN和IPv6规范主机保持同一认证目标',()=>{
  for(const [server,host,port] of [
    ['http://PROXY.example.test','proxy.example.test',80],
    ['https://proxy.example.test','PROXY.example.test',443],
    ['http://proxy.example.test.','proxy.example.test',80],
    ['http://例子.test:8081','xn--fsqu00a.test',8081],
    ['http://[2001:db8::1]:8081','2001:0db8:0:0:0:0:0:1',8081],
    ['https://[::1]','[::1]',443]
  ]) {
    const proxy={...credentials,server},probe=attempt({proxy,configuredProxy:{...proxy},authInfo:{isProxy:true,host,port}});
    assert.equal(probe.result()?.password,'fixture-secret',server);assert.equal(probe.decryptions(),1);
  }
});

test('非法代理、SOCKS、非规范挑战与无凭据状态不解密',()=>{
  for(const server of ['socks5://configured-proxy.test:8081','ftp://configured-proxy.test:8081','http://u:p@configured-proxy.test:8081','http://configured-proxy.test:8081/path','http://configured-proxy.test:8081/?secret=1','not-url']) {
    const proxy={...credentials,server},probe=attempt({proxy,configuredProxy:{...proxy}});assert.equal(probe.result(),null);assert.equal(probe.decryptions(),0);
  }
  for(const host of ['configured-proxy.test:8081','configured-proxy.test/path','[not-ipv6]']){const probe=attempt({authInfo:{...challenge,host}});assert.equal(probe.result(),null);assert.equal(probe.decryptions(),0);}
  const proxy={...credentials,username:'',passwordEncrypted:''},probe=attempt({proxy,configuredProxy:{...proxy}});assert.equal(probe.result(),null);assert.equal(probe.decryptions(),0);
});

test('无密码用户名不解密，解密失败真实抛错而不回退其他凭据',()=>{
  const proxy={...credentials,passwordEncrypted:''},probe=attempt({proxy,configuredProxy:{...proxy}});assert.deepEqual(probe.result(),{username:'fixture-user',password:''});assert.equal(probe.decryptions(),0);
  const failure=attempt({},new Error('fixture decode unavailable'));assert.throws(failure.result,/fixture decode unavailable/);assert.equal(failure.decryptions(),1);
});
