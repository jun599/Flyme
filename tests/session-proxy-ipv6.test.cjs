'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),net=require('node:net'),fs=require('node:fs'),path=require('node:path');
const {SessionProxyRouter}=require('../src/session-proxy.cjs'),{socksServer}=require('./fixtures/socks-server.cjs');

test('认证SOCKS5的IPv6上游同时支持HTTP与CONNECT，域名仍交上游解析',async t=>{
  const sockets=new Set();let target,socks,relay,router;
  t.after(async()=>{
    if(router)await router.closeAll();
    for(const socket of sockets)socket.destroy();
    if(relay?.listening)await new Promise(resolve=>relay.close(resolve));
    if(socks)await socks.close();
    if(target?.listening)await new Promise(resolve=>target.close(resolve));
  });
  target=http.createServer((request,response)=>response.end('ipv6-socks-target:'+request.url));
  await new Promise((resolve,reject)=>{target.once('error',reject);target.listen(0,'127.0.0.1',resolve);});
  socks=await socksServer({username:'fixture-ipv6',password:'fixture-pass',mapHost:host=>{assert.equal(host,'remote-ipv6-fixture.invalid');return'127.0.0.1';}});
  let relayConnections=0;
  relay=net.createServer(socket=>{
    relayConnections++;sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});
    const outgoing=net.connect({host:'127.0.0.1',port:socks.port});sockets.add(outgoing);outgoing.on('close',()=>sockets.delete(outgoing));outgoing.on('error',()=>socket.destroy());
    socket.once('close',()=>outgoing.destroy());outgoing.once('connect',()=>{socket.pipe(outgoing);outgoing.pipe(socket);});
  });
  await new Promise((resolve,reject)=>{relay.once('error',reject);relay.listen(0,'::1',resolve);});
  const session={rule:null,async clearAuthCache(){},async closeAllConnections(){},async setProxy(rule){this.rule=rule;}};
  router=new SessionProxyRouter({decode:value=>value});
  const snapshot=await router.configure(session,{proxy:{enabled:true,server:`socks5://[::1]:${relay.address().port}`,username:'fixture-ipv6',passwordEncrypted:'fixture-pass'}}),endpoint=new URL(session.rule.proxyRules);
  const credentials=router.credentials({session,proxy:snapshot,configuredProxy:snapshot,isCurrent:true,authInfo:{isProxy:true,host:'127.0.0.1',port:Number(endpoint.port)}});
  assert.ok(credentials);
  const issue=method=>new Promise((resolve,reject)=>{
    const request=http.request({host:endpoint.hostname,port:endpoint.port,method,path:method==='CONNECT'?`remote-ipv6-fixture.invalid:${target.address().port}`:`http://remote-ipv6-fixture.invalid:${target.address().port}/http`,headers:{'Proxy-Authorization':'Basic '+Buffer.from(credentials.username+':'+credentials.password).toString('base64')},agent:false});
    request.setTimeout(3000,()=>request.destroy(new Error('fixture timeout')));request.on('error',reject);
    request.on('response',response=>{let body='';response.on('data',chunk=>body+=chunk);response.on('end',()=>resolve({status:response.statusCode,body}));});
    request.on('connect',(response,socket,head)=>{
      sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',reject);
      if(response.statusCode!==200){socket.destroy();resolve({status:response.statusCode,body:head.toString()});return;}
      let body=head.toString();socket.on('data',chunk=>body+=chunk);socket.on('end',()=>resolve({status:response.statusCode,body}));socket.write('GET /connect HTTP/1.1\r\nHost: remote-ipv6-fixture.invalid\r\nConnection: close\r\n\r\n');
    });request.end();
  });
  const results=await Promise.allSettled([issue('GET'),issue('CONNECT')]);
  const report={at:new Date().toISOString(),scope:'isolated real IPv6 loopback SOCKS upstream; no real proxy credentials or app',relayConnections,http:results[0].status==='fulfilled'?{status:results[0].value.status,expectedBody:results[0].value.body==='ipv6-socks-target:/http'}:{error:results[0].reason.message},connect:results[1].status==='fulfilled'?{status:results[1].value.status,expectedBody:/ipv6-socks-target:\/connect/.test(results[1].value.body)}:{error:results[1].reason.message},remoteDnsConnections:socks.events.filter(event=>event.type==='connect'&&event.atyp===3).length};
  const reportFile=path.resolve(__dirname,'../output/acceptance/session-proxy-ipv6-probe.json');fs.mkdirSync(path.dirname(reportFile),{recursive:true});fs.writeFileSync(reportFile,JSON.stringify(report,null,2));
  assert.equal(report.http.status,200,'IPv6 SOCKS HTTP request failed');assert.equal(report.http.expectedBody,true);assert.equal(report.connect.status,200,'IPv6 SOCKS CONNECT request failed');assert.equal(report.connect.expectedBody,true);assert.equal(report.remoteDnsConnections,2);
});
