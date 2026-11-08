'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {ProxyInspector,IP_ENDPOINT}=require('../src/proxy-inspector.cjs');
function harness({body='{"ip":"203.0.113.4","country":"Test country","cc":"US"}',status=200,requestError,hold=false,timeoutMs=2000,authInfo}={}) {
  const requests=[],partitions=[],auth=[],sessions=[];
  const session={fromPartition:(partition,options)=>{partitions.push({partition,options});const ses={clearAuthCache:async()=>{},setProxy:async value=>{ses.route=value;},closeAllConnections:async()=>{ses.closed=(ses.closed||0)+1;}};sessions.push(ses);return ses;}};
  const net={request:options=>{
    const r=new EventEmitter();r.options=options;r.headers={};r.setHeader=(key,value)=>{r.headers[key]=value;};r.abort=()=>{r.aborted=true;r.emit('abort');};
    r.end=()=>{setImmediate(()=>{
      if(r.aborted)return;
      if(authInfo)r.emit('login',authInfo,(...args)=>auth.push(args));
      if(requestError){r.emit('error',Error(requestError));return;}
      if(hold)return;
      const response=new EventEmitter();response.statusCode=status;r.emit('response',response);
      if(r.aborted)return;response.emit('data',Buffer.from(body));if(!r.aborted)response.emit('end');
    });};requests.push(r);return r;
  }};
  const inspector=new ProxyInspector({session,net,decode:value=>value==='encrypted-password'?'secret-never-returned':value,timeoutMs});
  const proxy={enabled:true,server:'http://proxy.test:8080',username:'fixture-user',passwordEncrypted:'encrypted-password'};
  return {inspector,get ses(){return sessions[0];},requests,partitions,auth,proxy,sessions};
}
test('代理检测使用独立内存session和固定端点，返回有效IPv4/国家并释放连接',async()=>{
  const h=harness();const result=await h.inspector.inspect(h.proxy);await h.inspector.drain();
  assert.equal(result.ok,true);assert.equal(result.ip,'203.0.113.4');assert.equal(result.country,'Test country');assert.equal(result.countryCode,'US');assert.ok(Number.isInteger(result.latencyMs)&&result.latencyMs>=0);
  assert.equal(result.provider,'myip.com');assert.deepEqual(Object.keys(result).sort(),['checkedAt','country','countryCode','ip','latencyMs','ok','provider']);
  assert.match(h.partitions[0].partition,/^free-proxy-inspection-/);assert.equal(h.partitions[0].partition.startsWith('persist:'),false);assert.deepEqual(h.partitions[0].options,{cache:false});
  assert.deepEqual(h.ses.route,{mode:'fixed_servers',proxyRules:h.proxy.server,proxyBypassRules:'<-loopback>'});
  assert.equal(h.requests[0].options.session,h.ses);assert.equal(h.requests[0].options.url,IP_ENDPOINT);assert.equal(h.requests[0].options.redirect,'error');assert.equal(h.requests[0].options.useSessionCookies,false);
  assert.equal(h.requests[0].headers['Cache-Control'],'no-store');assert.equal(h.ses.closed,2);assert.equal(h.inspector.running,null);
});
test('IPv6和未知国家XX有效；错误格式、超长和注入字段不得成为成功',async()=>{
  const ipv6=harness({body:'{"ip":"2001:db8::5","country":"Unknown","cc":"XX"}'});assert.equal((await ipv6.inspector.inspect(ipv6.proxy)).ip,'2001:db8::5');
  for(const body of ['not json','{}','{"ip":"not-ip","country":"X","cc":"US"}','{"ip":"203.0.113.1","country":"X","cc":"us"}','{"ip":"203.0.113.1","country":"X\\nY","cc":"US"}','x'.repeat(8193)]){
    const h=harness({body});await assert.rejects(h.inspector.inspect(h.proxy),/格式无效|有效IP和国家|代理检测失败/);await h.inspector.drain();assert.equal(h.inspector.running,null);assert.equal(h.ses.closed,2);
  }
});
test('认证仅提供给相同配置与代理端点，网站认证和其他端点不能取得凭据',async()=>{
  for(const [authInfo,expected]of [[{isProxy:true,host:'proxy.test',port:8080},['fixture-user','secret-never-returned']],[{isProxy:false,host:'proxy.test',port:8080},[]],[{isProxy:true,host:'other.test',port:8080},[]],[{isProxy:true,host:'proxy.test',port:8081},[]]]){
    const h=harness({authInfo});await h.inspector.inspect(h.proxy);assert.deepEqual(h.auth,[expected]);
  }
});
test('密码无法解密时取消认证、固定失败并清理，下一次检测仍可成功',async()=>{
  const h=harness({hold:true}),decodeCalls=[];h.inspector.decode=value=>{decodeCalls.push(value);throw Error('PRIVATE_DECRYPT_FAILURE public-proxy-key');};
  const outcome=h.inspector.inspect(h.proxy).then(value=>({value}),error=>({error}));await new Promise(setImmediate);let escaped;
  try{h.requests[0].emit('login',{isProxy:true,host:'proxy.test',port:8080},(...args)=>h.auth.push(args));}catch(error){escaped=error;h.inspector.cancel(h.inspector.running.requestId);}
  const first=await outcome;await h.inspector.drain();assert.equal(escaped,undefined,'Native login callback must not throw out of the event');assert.equal(first.error?.message,'代理检测失败，请检查代理、认证或网络后重试');assert.deepEqual(h.auth,[[]]);assert.equal(h.requests[0].aborted,true);assert.equal(h.inspector.running,null);assert.equal(h.inspector.unreleased.size,0);assert.equal(decodeCalls.length,1);assert.equal(first.error.message.includes('PRIVATE'),false);
  h.inspector.decode=()=> 'public-reentered-password';const next=h.inspector.inspect(h.proxy);await new Promise(setImmediate);const request=h.requests.at(-1);request.emit('login',{isProxy:true,host:'proxy.test',port:8080},(...args)=>h.auth.push(args));
  const response=new EventEmitter();response.statusCode=200;request.emit('response',response);response.emit('data',Buffer.from('{"ip":"203.0.113.4","country":"Test country","cc":"US"}'));response.emit('end');
  assert.equal((await next).ok,true);await h.inspector.drain();assert.deepEqual(h.auth.at(-1),['fixture-user','public-reentered-password']);assert.equal(h.inspector.unreleased.size,0);assert.equal(h.partitions.length,1);
});
for(const ending of ['cancel','close'])test('检测'+ending+'后迟到认证不能解密或重新发送凭据',async()=>{
  const h=harness({hold:true});let reads=0;h.inspector.decode=()=>{reads++;throw Error('PRIVATE_LATE_DECODE');};
  const operation=h.inspector.inspect(h.proxy,{requestId:'public-auth-race'}).then(value=>({value}),error=>({error}));await new Promise(setImmediate);
  if(ending==='cancel')h.inspector.cancel('public-auth-race');else h.inspector.close();
  assert.doesNotThrow(()=>h.requests[0].emit('login',{isProxy:true,host:'proxy.test',port:8080},(...args)=>h.auth.push(args)));
  const result=await operation;assert.match(result.error.message,/已取消/);assert.equal(reads,0);assert.deepEqual(h.auth,[[]]);await h.inspector.drain();assert.equal(h.inspector.unreleased.size,0);
});
test('解密过程中检测被取消时仍只取消一次认证且保留取消语义',async()=>{
  const h=harness({hold:true});h.inspector.decode=()=>{h.inspector.cancel('public-decode-race');throw Error('PRIVATE_DECODE_AFTER_CANCEL');};
  const operation=h.inspector.inspect(h.proxy,{requestId:'public-decode-race'}).then(value=>({value}),error=>({error}));await new Promise(setImmediate);let escaped;
  try{h.requests[0].emit('login',{isProxy:true,host:'proxy.test',port:8080},(...args)=>h.auth.push(args));}catch(error){escaped=error;}
  const result=await operation;await h.inspector.drain();assert.equal(escaped,undefined);assert.match(result.error.message,/已取消/);assert.deepEqual(h.auth,[[]]);assert.equal(h.inspector.unreleased.size,0);
});
for(const ending of ['decrypt-failed','cancelled'])test('原生认证挑战已失效时'+ending+'仍收敛失败与清理，不重复回调',async()=>{
  const h=harness({hold:true});h.inspector.decode=()=>{throw Error('PRIVATE_CIPHER_FAILURE');};
  const operation=h.inspector.inspect(h.proxy,{requestId:'public-disposed-challenge'}).then(value=>({value}),error=>({error}));await new Promise(setImmediate);
  if(ending==='cancelled')h.inspector.cancel('public-disposed-challenge');let acknowledgements=0,escaped;
  try{h.requests[0].emit('login',{isProxy:true,host:'proxy.test',port:8080},()=>{acknowledgements++;throw Error('PRIVATE_NATIVE_CHALLENGE_DISPOSED');});}catch(error){escaped=error;}
  const result=await operation;await h.inspector.drain();assert.equal(escaped,undefined);assert.equal(acknowledgements,1);assert.equal(h.requests[0].aborted,true);assert.match(result.error.message,ending==='cancelled'?/已取消/:/代理检测失败/);assert.equal(result.error.message.includes('PRIVATE'),false);assert.equal(h.inspector.unreleased.size,0);
});
test('网络和非200错误脱敏，不将用户名、密码或URL写入返回或错误',async()=>{
  for(const options of [{requestError:'http://fixture-user:secret-never-returned@proxy.test:8080/private'},{status:407},{status:302}]){
    const h=harness(options);await assert.rejects(h.inspector.inspect(h.proxy),error=>error.message==='代理检测失败，请检查代理、认证或网络后重试');await h.inspector.drain();assert.equal(h.ses.closed,2);
  }
});
test('检测超时、中途取消、退出与并发均收尾，后续检测不会复用迟到session',async()=>{
  const h=harness({hold:true,timeoutMs:25});const first=h.inspector.inspect(h.proxy);
  await assert.rejects(h.inspector.inspect(h.proxy),/正在进行/);await assert.rejects(first,/超时/);assert.equal(h.requests[0].aborted,true);assert.equal(h.inspector.running,null);
  const pending=h.inspector.inspect(h.proxy,{requestId:'cancel-public-probe'});setImmediate(()=>h.inspector.cancel('cancel-public-probe'));await assert.rejects(pending,/已取消/);assert.equal(h.inspector.running,null);
  const last=h.inspector.inspect(h.proxy);setImmediate(()=>h.inspector.close());await assert.rejects(last,/取消|代理检测失败/);await assert.rejects(h.inspector.inspect(h.proxy),/退出/);
  await h.inspector.drain();assert.equal(new Set(h.partitions.map(x=>x.partition)).size,h.sessions.length);assert.equal(h.sessions.reduce((n,x)=>n+x.closed,0),6);
});
test('代理未启用时拒绝，不创建session、不发请求或改变网络配置',async()=>{
  const h=harness();await assert.rejects(h.inspector.inspect({...h.proxy,enabled:false}),/启用独立代理/);assert.equal(h.partitions.length,0);assert.equal(h.requests.length,0);assert.equal(h.sessions.length,0);
});
test('原生setProxy挂起时超时和取消立即返回；迟到配置只能收尾自己的session',async()=>{
  for(const cancel of [false,true]){
    const h=harness({timeoutMs:cancel?1000:10});let release;
    const held=new Promise(resolve=>{release=resolve;}),create=h.inspector.session.fromPartition;
    h.inspector.session.fromPartition=(...args)=>{const ses=create(...args);if(h.sessions.length===1)ses.setProxy=()=>held;return ses;};
    const old=h.inspector.inspect(h.proxy,{requestId:'old-public-operation'});
    if(cancel)setTimeout(()=>h.inspector.cancel('old-public-operation'),10);
    const early=await Promise.race([old.then(()=>({kind:'success'}),error=>({kind:'error',message:error.message})),new Promise(resolve=>setTimeout(()=>resolve({kind:'hung'}),200))]);
    assert.equal(early.kind,'error');assert.match(early.message,cancel?/已取消/:/超时/);assert.equal(h.inspector.running,null);assert.equal(h.requests.length,0);
    const newer=await h.inspector.inspect(h.proxy,{requestId:'new-public-operation'});assert.equal(newer.ip,'203.0.113.4');assert.equal(h.requests.length,1);assert.equal(h.requests[0].options.session,h.sessions[1]);
    release();await h.inspector.drain();assert.equal(h.requests.length,1,'迟到configure不再发网络请求');assert.equal(h.inspector.unreleased.size,0);assert.notEqual(h.partitions[0].partition,h.partitions[1].partition);
  }
});
test('释放阶段挂起不挂UI；旧取消标识不取消新检测，迟到释放不改变新路由',async()=>{
  const h=harness();let release;
  const held=new Promise(resolve=>{release=resolve;}),create=h.inspector.session.fromPartition;
  h.inspector.session.fromPartition=(...args)=>{const ses=create(...args);if(h.sessions.length===1){let calls=0;ses.closeAllConnections=()=>++calls===1?Promise.resolve():held;}return ses;};
  const result=await Promise.race([h.inspector.inspect(h.proxy,{requestId:'cleanup-old-operation'}),new Promise((_,reject)=>setTimeout(()=>reject(Error('UI blocked on cleanup')),200))]);assert.equal(result.ok,true);assert.equal(h.inspector.unreleased.size,1);
  const next=h.inspector.inspect(h.proxy,{requestId:'cleanup-new-operation'});h.inspector.cancel('cleanup-old-operation');assert.equal((await next).ok,true);
  assert.equal(h.sessions[1].route.proxyRules,h.proxy.server);release();await h.inspector.drain();assert.equal(h.inspector.unreleased.size,0);
});
test('释放失败明确报告且限制未释放资源，网络成功不会被清理错误伪报为失败',async()=>{
  const h=harness();let failures=0;h.inspector.onCleanupError=()=>{failures++;};
  const create=h.inspector.session.fromPartition;
  h.inspector.session.fromPartition=(...args)=>{const ses=create(...args);let calls=0;ses.closeAllConnections=async()=>{if(++calls>1)throw Error('private cleanup error');};return ses;};
  for(let n=0;n<4;n++){assert.equal((await h.inspector.inspect(h.proxy)).ok,true);await h.inspector.drain();}
  assert.equal(failures,4);assert.equal(h.inspector.unreleased.size,4);await assert.rejects(h.inspector.inspect(h.proxy),/仍在释放/);assert.equal(h.partitions.length,4);
});
test('只复用已经完整释放的专用session，多次正常检测不累积原生session',async()=>{
  const h=harness();let authClears=0;
  for(let n=0;n<12;n++){
    await h.inspector.inspect(h.proxy);await h.inspector.drain();
    if(n===0)h.ses.clearAuthCache=async()=>{authClears++;};
    assert.equal(h.inspector.unreleased.size,0);assert.equal(h.inspector.idleSessions.length,1);
  }
  assert.equal(h.partitions.length,1);assert.equal(new Set(h.requests.map(x=>x.options.session)).size,1);assert.equal(authClears,11,'每次复用必须先清掉前次代理认证缓存');
});
