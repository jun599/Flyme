'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),net=require('node:net'),{once}=require('node:events');
const {SessionProxyRouter}=require('../src/session-proxy.cjs'),{socksServer}=require('./fixtures/socks-server.cjs');
const proxy=(port,username=' fixture%@ ',password=' p:@% 密 ')=>( {enabled:true,server:`socks5://127.0.0.1:${port}`,username,passwordEncrypted:password} );
function session(){return {calls:[],async clearAuthCache(){this.calls.push('clear');},async setProxy(value){this.rule=value;this.calls.push('set');},async closeAllConnections(){this.calls.push('close');}};}
function request(rule,headers={}){const url=new URL(rule);return new Promise((resolve,reject)=>{const req=http.request({host:url.hostname,port:url.port,path:'http://remote-socks-fixture.invalid:18081/check',headers,agent:false},res=>{let text='';res.setEncoding('utf8');res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,text}));});req.on('error',reject);req.end();});}
const authorization=credentials=>({ 'Proxy-Authorization':'Basic '+Buffer.from(credentials.username+':'+credentials.password).toString('base64') });
async function credentials(router,ses,snapshot){const endpoint=new URL(ses.rule.proxyRules);return router.credentials({session:ses,proxy:snapshot,configuredProxy:snapshot,authInfo:{isProxy:true,host:'127.0.0.1',port:Number(endpoint.port)},isCurrent:true});}
test('SOCKS5真实HTTP/CONNECT、百分号空格Unicode凭据、远端DNS、环回认证和端口释放',async()=>{
  const target=http.createServer((req,res)=>res.end('through-socks:'+req.url));await new Promise(resolve=>target.listen(0,'127.0.0.1',resolve));
  const expectedUser=' fixture%@ ',expectedPassword=' p:@% 密 ',socks=await socksServer({username:expectedUser,password:expectedPassword,mapHost:host=>{assert.equal(host,'remote-socks-fixture.invalid');return '127.0.0.1';}}),ses=session(),router=new SessionProxyRouter({decode:value=>value});
  // Keep the destination port in the URL real while the hostname remains unresolvable locally.
  const issue=(method='GET')=>{const endpoint=new URL(ses.rule.proxyRules);return new Promise((resolve,reject)=>{const req=http.request({host:endpoint.hostname,port:endpoint.port,method,path:method==='CONNECT'?`remote-socks-fixture.invalid:${target.address().port}`:`http://remote-socks-fixture.invalid:${target.address().port}/check`,headers:authorization(router.credentials({session:ses,proxy:snapshot,configuredProxy:snapshot,isCurrent:true,authInfo:{isProxy:true,host:'127.0.0.1',port:Number(endpoint.port)}})),agent:false},res=>{let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,text}));});req.on('error',reject);req.on('connect',(res,socket,head)=>{if(res.statusCode!==200){socket.destroy();resolve({status:res.statusCode,text:''});return;}let text=head.toString();socket.on('data',chunk=>text+=chunk);socket.on('end',()=>resolve({status:200,text}));socket.on('error',reject);socket.write('GET /tunnel HTTP/1.1\r\nHost: remote-socks-fixture.invalid\r\nConnection: close\r\n\r\n');});req.end();});};
  let snapshot,port;
  try{
    snapshot=await router.configure(ses,{proxy:proxy(socks.port)});const endpoint=new URL(ses.rule.proxyRules);port=Number(endpoint.port);
    assert.equal(endpoint.hostname,'127.0.0.1');assert.equal(endpoint.username,'');assert.equal(endpoint.password,'');
    assert.equal((await request(ses.rule.proxyRules)).status,407);assert.equal(socks.events.length,0);
    const a=await issue();assert.equal(a.status,200);assert.equal(a.text,'through-socks:/check');
    const b=await issue('CONNECT');assert.equal(b.status,200);assert.match(b.text,/through-socks:\/tunnel/);
    assert.ok(socks.events.filter(event=>event.type==='auth').every(event=>event.accepted));assert.equal(socks.events.filter(event=>event.type==='connect'&&event.atyp===3).length,2);
    assert.equal(await router.configure(ses,{proxy:proxy(socks.port)}),snapshot);assert.equal(ses.calls.filter(item=>item==='set').length,1);
    await router.release(ses);assert.equal(router.isCurrent(ses,snapshot),false);
    const socket=net.connect({host:'127.0.0.1',port});await assert.rejects(once(socket,'connect'),/ECONNREFUSED/);socket.destroy();
  }finally{await router.closeAll();await socks.close();await new Promise(resolve=>target.close(resolve));}
});
test('每session独立本地凭据；旧挑战、错地址、非代理和失败上游不回退直连',async()=>{
  const socks=await socksServer({username:'u',password:'p'}),router=new SessionProxyRouter({decode:value=>value}),a=session(),b=session();
  try{
    const ap=await router.configure(a,{proxy:proxy(socks.port,'u','p')}),bp=await router.configure(b,{proxy:proxy(socks.port,'u','wrong')});
    const ac=await credentials(router,a,ap),bc=await credentials(router,b,bp);assert.notEqual(ac.password,bc.password);assert.notEqual(a.rule.proxyRules,b.rule.proxyRules);
    const base={session:a,proxy:ap,configuredProxy:ap,isCurrent:true,authInfo:{isProxy:true,host:'127.0.0.1',port:Number(new URL(a.rule.proxyRules).port)}};
    for(const patch of [{isCurrent:false},{session:b},{configuredProxy:{...ap}},{proxy:{...ap,username:'other'}},{authInfo:{...base.authInfo,isProxy:false}},{authInfo:{...base.authInfo,host:'localhost'}},{authInfo:{...base.authInfo,port:1}}])assert.equal(router.credentials({...base,...patch}),null);
    const failed=await request(b.rule.proxyRules,authorization(bc));assert.ok(failed.status>=500);assert.doesNotMatch(failed.text,/wrong/);assert.equal(b.rule.mode,'fixed_servers');assert.equal(socks.events.at(-1).accepted,false);
  }finally{await router.closeAll();await socks.close();}
});
test('代理切换、无认证SOCKS/HTTP/系统、失败清理和排队退出不泄漏监听',async()=>{
  const router=new SessionProxyRouter({decode:value=>value}),ses=session();
  const noAuth={enabled:true,server:'socks5://127.0.0.1:1080',username:'',passwordEncrypted:''};
  await router.configure(ses,{proxy:noAuth});assert.equal(ses.rule.proxyRules,noAuth.server);assert.equal(router.bridges.size,0);
  await router.configure(ses,{proxy:{...noAuth,server:'http://127.0.0.1:8080',username:'u',passwordEncrypted:'p'}});assert.equal(router.bridges.size,0);
  await router.configure(ses,{proxy:{...noAuth,enabled:false}});assert.deepEqual(ses.rule,{mode:'system'});
  const broken=session();broken.setProxy=async()=>{throw Error('private-credential-do-not-echo');};await assert.rejects(router.configure(broken,{proxy:proxy(1080)}),error=>!error.message.includes('private-credential')&&/配置失败/.test(error.message));assert.equal(router.bridges.size,0);
  await router.closeAll();await assert.rejects(router.configure(ses,{proxy:noAuth}),/正在退出/);assert.equal(router.configurations.size,0);
});
test('退出尽力释放所有桥接，session关闭失败不得报告清理成功',async()=>{
  const router=new SessionProxyRouter({decode:value=>value}),ses=session();
  await router.configure(ses,{proxy:proxy(1080)});const port=Number(new URL(ses.rule.proxyRules).port);
  ses.closeAllConnections=async()=>{throw Error('private-session-error');};
  await assert.rejects(router.closeAll(),error=>error.message==='本地代理连接释放未完成');assert.equal(router.bridges.size,0);
  const socket=net.connect({host:'127.0.0.1',port});await assert.rejects(once(socket,'connect'),/ECONNREFUSED/);socket.destroy();
});
