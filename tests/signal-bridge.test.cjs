'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const WebSocket=require('ws');
const {SignalLocalBridge}=require('../src/signal-bridge.cjs');
const open=(url,token,options={})=>new Promise((resolve,reject)=>{const ws=new WebSocket(url,{headers:{Authorization:`Bearer ${token}`,...options}});ws.once('open',()=>resolve(ws));ws.once('error',reject)});
const message=ws=>new Promise(resolve=>ws.once('message',data=>resolve(JSON.parse(data))));
const closed=ws=>new Promise(resolve=>ws.once('close',resolve));
const send=(ws,value)=>ws.send(JSON.stringify(value));
function session(){return {configuration:id=>({revision:1,id}),request:async p=>({text:p.text}),cancel:()=>true,configure(){this.invalidated=(this.invalidated||0)+1}}}
async function setup(t){const states=[],ready=[],disconnect=[],pointerFocus=[];let disconnected;const disconnectedPromise=new Promise(r=>disconnected=r);const bridge=new SignalLocalBridge({onState:(...a)=>states.push(a),onReady:(...a)=>ready.push(a),onPointerFocus:(...a)=>pointerFocus.push(a),onDisconnect:(...a)=>{disconnect.push(a);disconnected()}});await bridge.start();t.after(()=>bridge.close());const s=session(),reg=bridge.register('a',s);reg.bindProcess(123);return {bridge,s,reg,states,ready,disconnect,pointerFocus,disconnectedPromise};}
async function hello(reg,version=2,headers){const ws=await open(reg.url,reg.token,headers);const result=Promise.race([message(ws),closed(ws).then(code=>({closed:code}))]);send(ws,{type:'hello',version,pid:123,handle:'42'});assert.deepEqual(await result,{type:'hello',version});return ws}
async function synchronize(ws){const reply=message(ws);send(ws,{type:'request',id:'synchronize',method:'cancel',params:{requestId:'unused'}});await reply;}
async function present(reg,ws,active){const incoming=message(ws),pending=reg.present(active);const frame=await incoming;send(ws,{type:'presented',id:frame.id,active,ok:true});await pending;return frame;}

const waitHeader={'X-Flyme-Translation-Wait':'1'};
function sendTranslation(ws,id) {
  send(ws,{type:'request',id,method:'translate',params:{requestId:id}});
}
async function flushFrames(ws) {
  const pong=new Promise(resolve=>ws.once('pong',resolve));
  ws.ping();
  await pong;
}

test('only a parked translation on a capable connection gets periodic, request-specific progress', {timeout:5000}, async t=>{
  const f=await setup(t),ws=await hello(f.reg,3,waitHeader);
  const other=f.bridge.register('other',session());other.bindProcess(123);
  const wsOther=await hello(other,3,waitHeader);
  t.mock.timers.enable({apis:['setInterval']});
  const frames=[],otherFrames=[];
  ws.on('message',body=>frames.push(JSON.parse(body)));
  wsOther.on('message',body=>otherFrames.push(JSON.parse(body)));
  const parked=Promise.withResolvers();
  let onWait;
  f.s.request=(params,startWaiting)=>{
    if(params.requestId==='normal')return {text:'normal'};
    onWait=startWaiting;
    return parked.promise;
  };
  sendTranslation(ws,'normal');sendTranslation(ws,'queued');await flushFrames(ws);
  t.mock.timers.tick(60001);await flushFrames(ws);
  assert.deepEqual(frames,[{type:'response',id:'normal',result:{text:'normal'}}]);
  const stop=onWait();
  const wait={type:'translation-wait',id:'queued'};
  await flushFrames(ws);assert.deepEqual(frames.splice(1),[wait]);
  t.mock.timers.tick(20000);await flushFrames(ws);assert.deepEqual(frames.splice(1),[wait]);
  stop();
  t.mock.timers.tick(60001);await flushFrames(ws);assert.equal(frames.length,1);
  // A probe may be rate-limited again. Settlement must release this new timer.
  onWait();parked.resolve({text:'done'});await flushFrames(ws);
  t.mock.timers.tick(60001);await flushFrames(ws);await flushFrames(wsOther);
  assert.deepEqual(frames.slice(1),[wait,{type:'response',id:'queued',result:{text:'done'}}]);
  assert.deepEqual(otherFrames,[]);
});

test('legacy v3 clients and earlier handshakes only receive the final translation response',{timeout:5000},async t=>{
  for(const [version,headers] of [[3,{}],[2,waitHeader],[3,{'X-Flyme-Translation-Wait':'0'}]]) {
    const f=await setup(t),ws=await hello(f.reg,version,headers);
    let capability;
    f.s.request=(_,onWait)=>{capability=typeof onWait;return {text:'done'};};
    const reply=message(ws);sendTranslation(ws,'legacy');
    assert.deepEqual(await reply,{type:'response',id:'legacy',result:{text:'done'}});
    assert.equal(capability,'undefined');
    await f.reg.close();
  }
});

test('quiescing and disconnecting release parked translation notices even before the underlying request ends',{timeout:5000},async t=>{
  const f=await setup(t);
  const other=f.bridge.register('second',f.s);other.bindProcess(123);
  const clients=[await hello(f.reg,3,waitHeader),await hello(other,3,waitHeader)];
  const pending=Promise.withResolvers();
  f.s.request=(_,onWait)=>{onWait();return pending.promise;};
  for(const ws of clients) {
    const notice=message(ws);sendTranslation(ws,'waiting');
    assert.deepEqual(await notice,{type:'translation-wait',id:'waiting'});
  }
  f.reg.quiesce();clients[1].terminate();await f.disconnectedPromise;
  assert.equal(f.bridge.registrations.get('a').translationWaits.size,0);
  assert.equal(f.bridge.registrations.get('second').translationWaits.size,0);
  pending.reject(new Error('cancelled'));
});

test('an early child hello waits for the launcher PID and still rejects an unrelated PID', async t => {
  const f = await setup(t);
  for (const claimed of [123,999]) {
    const account = 'starting-' + claimed;
    const reg = f.bridge.register(account, session());
    const ws = await open(reg.url,reg.token);
    const received = Promise.race([message(ws),closed(ws)]);
    assert.equal(f.bridge.registrations.get(account).socket.isPaused,true);
    send(ws,{type:'hello',version:3,pid:claimed,handle:'42'});
    assert.equal(reg.ready,false);
    reg.bindProcess(123);
    assert.deepEqual(await received,claimed===123 ? {type:'hello',version:3} : 1008);
    assert.equal(reg.ready,claimed===123);
    await reg.close();
  }
});

test('v3 pointer focus belongs to the authenticated account only after its current presentation is acknowledged', async t => {
  const f=await setup(t),ws=await hello(f.reg,3);
  send(ws,{type:'pointer-focus'});await synchronize(ws);assert.deepEqual(f.pointerFocus,[]);
  const incoming=message(ws),showing=f.reg.present(true),show=await incoming;
  assert.deepEqual(show,{type:'presentation',id:1,active:true});
  send(ws,{type:'pointer-focus'});await synchronize(ws);assert.deepEqual(f.pointerFocus,[]);
  send(ws,{type:'presented',id:show.id,active:true,ok:true});await showing;
  send(ws,{type:'pointer-focus'});await synchronize(ws);assert.deepEqual(f.pointerFocus,[['a']]);
  const next=message(ws),hiding=f.reg.present(false),hide=await next;
  send(ws,{type:'pointer-focus'});await synchronize(ws);assert.deepEqual(f.pointerFocus,[['a']]);
  send(ws,{type:'presented',id:hide.id,active:false,ok:true});await hiding;
  send(ws,{type:'pointer-focus'});await synchronize(ws);assert.deepEqual(f.pointerFocus,[['a']]);
  await present(f.reg,ws,true);
  send(ws,{type:'pointer-focus'});await synchronize(ws);assert.deepEqual(f.pointerFocus,[['a'],['a']]);
  f.reg.quiesce();
  send(ws,{type:'pointer-focus'});
  const pong=new Promise(resolve=>ws.once('pong',resolve));ws.ping();await pong;
  assert.deepEqual(f.pointerFocus,[['a'],['a']]);
});

test('v2 clients retain their original handshake and presentation frames without pointer-focus privileges', async t => {
  const f=await setup(t),ws=await hello(f.reg);
  assert.deepEqual(await present(f.reg,ws,true),{type:'presentation',id:1,active:true});
  await synchronize(ws);
  const done=closed(ws);send(ws,{type:'pointer-focus'});assert.equal(await done,1008);
  assert.deepEqual(f.pointerFocus,[]);
});

test('pointer focus rejects injected account, coordinates, body or payload fields', async t => {
  for(const extra of [{accountId:'other'},{x:4},{y:8},{text:'body'},{payload:{}}]){
    const f=await setup(t),ws=await hello(f.reg,3);
    await present(f.reg,ws,true);
    const done=closed(ws);send(ws,{type:'pointer-focus',...extra});assert.equal(await done,1008);
    assert.deepEqual(f.pointerFocus,[]);
  }
});

test('pointer focus requires a successful supported-version PID handshake', async t => {
  for(const frame of [{type:'pointer-focus'},...[[3,999],[1,123],[4,123],['3',123]].map(([version,pid])=>({type:'hello',version,pid,handle:'42'}))]){
    const f=await setup(t),ws=await open(f.reg.url,f.reg.token),done=closed(ws);
    send(ws,frame);assert.equal(await done,1008);assert.deepEqual(f.pointerFocus,[]);assert.deepEqual(f.ready,[]);
  }
});

test('failed presentation and a reconnected v3 socket cannot reuse old pointer-focus authorization', async t => {
  const f=await setup(t),ws=await hello(f.reg,3);
  await present(f.reg,ws,true);
  const incoming=message(ws),pending=f.reg.present(true),rejected=assert.rejects(pending,/显示/),frame=await incoming;
  send(ws,{type:'presented',id:frame.id,active:true,ok:false});await rejected;
  send(ws,{type:'pointer-focus'});await synchronize(ws);assert.deepEqual(f.pointerFocus,[]);
  await present(f.reg,ws,true);
  ws.close();await f.disconnectedPromise;
  const reopened=await hello(f.reg,3);
  send(reopened,{type:'pointer-focus'});await synchronize(reopened);assert.deepEqual(f.pointerFocus,[]);
  await present(f.reg,reopened,true);
  send(reopened,{type:'pointer-focus'});await synchronize(reopened);assert.deepEqual(f.pointerFocus,[['a']]);
});

test('pointer focus callback uses each socket registration rather than any peer-supplied identity', async t => {
  const f=await setup(t),other=f.bridge.register('b',session());other.bindProcess(123);
  const a=await hello(f.reg,3),b=await hello(other,3);
  await present(f.reg,a,true);await present(other,b,true);
  send(a,{type:'pointer-focus'});await synchronize(a);
  send(b,{type:'pointer-focus'});await synchronize(b);
  assert.deepEqual(f.pointerFocus,[['a'],['b']]);
});

test('presentation completes only after a matching rendered-window acknowledgement', async t => {
  const { reg } = await setup(t), ws = await hello(reg);
  assert.equal(typeof reg.present, 'function');
  const incoming = message(ws);
  let settled = false;
  const pending = reg.present(true);
  pending.then(() => { settled = true; });
  const frame = await incoming;
  assert.deepEqual(frame, { type: 'presentation', id: 1, active: true });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(settled, false);
  assert.equal(reg.present(true), pending);
  send(ws, { type: 'presented', id: frame.id, active: true, ok: true });
  assert.equal(await pending, true);
  assert.throws(() => reg.notify('presentation', { active: true }), /事件无效/);
  ws.close();
});

test('a delayed window acknowledgement leaves both accounts connected and background unread reports available', async t => {
  const f=await setup(t),a=await hello(f.reg,3);
  const regB=f.bridge.register('b',session());regB.bindProcess(123);
  const b=await hello(regB,3);
  t.mock.timers.enable({apis:['setTimeout']});
  const incoming=message(a),showing=f.reg.present(true);
  const frame=await incoming;
  t.mock.timers.tick(60000);
  await present(regB,b,true);
  send(b,{type:'pointer-focus'});
  await synchronize(b);
  send(a,{type:'pointer-focus'});
  send(a,{type:'state',linked:true,unread:7});
  await synchronize(a);
  assert.deepEqual(f.pointerFocus,[['b']]);
  assert.deepEqual(f.states,[['a',{linked:true,unread:7}]]);
  assert.deepEqual(f.disconnect,[]);
  send(a,{type:'presented',id:frame.id,active:true,ok:true});
  assert.equal(await showing,true);
});

test('superseded show or hide acknowledgements cannot reclaim pointer focus or fail the latest request', async t => {
  const f=await setup(t),ws=await hello(f.reg,3);
  const before=message(ws),showing=f.reg.present(true),show=await before;
  const next=message(ws),hiding=f.reg.present(false),hide=await next;
  assert.equal(await showing,false);
  send(ws,{type:'presented',id:show.id,active:true,ok:true});
  send(ws,{type:'pointer-focus'});await synchronize(ws);
  assert.deepEqual(f.pointerFocus,[]);
  const after=message(ws),restoring=f.reg.present(true),latest=await after;
  assert.equal(await hiding,false);
  send(ws,{type:'presented',id:hide.id,active:false,ok:false});
  send(ws,{type:'pointer-focus'});await synchronize(ws);
  assert.deepEqual(f.pointerFocus,[]);
  send(ws,{type:'presented',id:latest.id,active:true,ok:true});
  assert.equal(await restoring,true);
  send(ws,{type:'pointer-focus'});await synchronize(ws);
  assert.deepEqual(f.pointerFocus,[['a']]);
});

test('presentation shutdown, malformed acknowledgement and client failure reject the waiter', async t => {
  for (const mode of ['quiesce', 'disconnect', 'mismatch', 'failed']) {
    const f = await setup(t), ws = await hello(f.reg);
    assert.equal(typeof f.reg.present, 'function');
    const incoming = message(ws), pending = f.reg.present(true);
    const rejected = assert.rejects(pending, /显示|关闭|断开/);
    const frame = await incoming;
    if (mode === 'quiesce') f.reg.quiesce();
    else if (mode === 'disconnect') ws.close();
    else send(ws, { type: 'presented', id: mode === 'mismatch' ? frame.id + 1 : frame.id, active: true, ok: false });
    await rejected;
    await f.reg.close();
  }
});

test('native focus events accept only the authenticated boolean state', async t => {
  const { reg } = await setup(t), ws = await hello(reg);
  for (const focused of [true, false]) {
    const next = message(ws);
    reg.notify('focus', { focused });
    assert.deepEqual(await next, { type: 'event', name: 'focus', payload: { focused } });
  }
  assert.throws(() => reg.notify('focus', { focused: 1 }));
  assert.throws(() => reg.notify('focus', { focused: true, accountId: 'other' }));
  ws.close();
});
test('认证、握手、请求关联、通知和状态',async t=>{const f=await setup(t);await assert.rejects(open(f.reg.url,'wrong'));await assert.rejects(open(f.reg.url,f.reg.token,{Origin:'https://evil.test'}));const ws=await hello(f.reg);assert.deepEqual(f.ready,[['a',{pid:123,handle:'42'}]]);const reply=message(ws);send(ws,{type:'request',id:'1',method:'configuration',params:{conversationId:'c'}});assert.deepEqual(await reply,{type:'response',id:'1',result:{revision:1,id:'c'}});send(ws,{type:'state',linked:true,unread:2});const sync=message(ws);send(ws,{type:'request',id:'sync',method:'cancel',params:{requestId:'sync'}});await sync;assert.deepEqual(f.states,[['a',{linked:true,unread:2}]]);const event=message(ws);f.reg.notify('configuration',{revision:2});assert.deepEqual(await event,{type:'event',name:'configuration',payload:{revision:2}});assert.throws(()=>f.reg.notify('execute',{code:'x'}));ws.close();await f.disconnectedPromise;assert.equal(f.s.invalidated,1);assert.equal(f.disconnect.length,1);});
test('错误 PID 和重复连接被拒绝，合法连接不受影响',async t=>{const f=await setup(t);let bad=await open(f.reg.url,f.reg.token);let done=closed(bad);send(bad,{type:'hello',version:2,pid:999,handle:'42'});await done;const ws=await hello(f.reg);await assert.rejects(open(f.reg.url,f.reg.token));const reply=message(ws);send(ws,{type:'request',id:'x',method:'cancel',params:{requestId:'x'}});assert.equal((await reply).result,true);ws.close();});
test('错误不会泄露服务异常，非法协议断连',async t=>{const f=await setup(t);f.s.request=async()=>{throw Error('secret-api-key')};const ws=await hello(f.reg);const reply=message(ws);send(ws,{type:'request',id:'x',method:'translate',params:{requestId:'x'}});const response=await reply;assert.equal(response.id,'x');assert.doesNotMatch(JSON.stringify(response),/secret-api-key/);const done=closed(ws);send(ws,{type:'state',linked:true,unread:-1});await done;});


test('真实翻译会话断连撤销慢请求，迟到结果不进入缓存',async t=>{
  const fs=require('node:fs/promises'),path=require('node:path');
  const {TranslationQueue}=require('../src/translation-queue.cjs');
  const {SignalTranslationSession}=require('../src/signal-translation.cjs');
  const dir=await fs.mkdtemp(path.resolve('output/signal-bridge-test-'));const queue=new TranslationQueue();let resolveSlow,calls=0;
  const slow=new Promise(r=>resolveSlow=r);
  const translation=new SignalTranslationSession({accountId:'a',queue,cacheDirectory:dir,getTranslation:()=>({incoming:true,outgoing:true,group:true,from:'en',to:'zh',outgoingTo:'en'}),getServiceIdentity:()=> 'service',getSettings:()=>({historyTranslation:true}),isSelected:()=>true,translate:()=>{calls++;return calls===1?slow:Promise.resolve({text:'fresh'});}});
  const f=await setup(t);await f.reg.close();const reg=f.bridge.register('b',translation);reg.bindProcess(123);
  t.after(async()=>{await reg.close();await translation.close();queue.close();await fs.rm(dir,{recursive:true,force:true});});
  const ws=await hello(reg);const payload={requestId:'r',revision:1,direction:'incoming',conversationId:'c',conversationType:'private',text:'body',messageId:'m',sentAt:Date.now(),isSelf:false};
  send(ws,{type:'request',id:'r',method:'translate',params:payload});
  const ack=message(ws);send(ws,{type:'request',id:'sync',method:'configuration',params:{conversationId:'c'}});await ack;assert.equal(calls,1);
  await reg.close();resolveSlow({text:'late'});
  assert.equal((await translation.request({...payload,requestId:'new',revision:2})).text,'fresh');assert.equal(calls,2);
});
test('取消请求关联及安全策略提示',async t=>{const f=await setup(t);let pendingReject;f.s.request=()=>new Promise((resolve,reject)=>{pendingReject=reject});f.s.cancel=requestId=>{assert.equal(requestId,'send');pendingReject(new Error('Signal 翻译请求已取消'));return true};const ws=await hello(f.reg);send(ws,{type:'request',id:'send',method:'translate',params:{requestId:'send'}});const results=[];const both=new Promise(resolve=>ws.on('message',d=>{results.push(JSON.parse(d));if(results.length===2)resolve()}));send(ws,{type:'request',id:'cancel',method:'cancel',params:{requestId:'send'}});await both;assert.equal(results.find(r=>r.id==='cancel').result,true);assert.deepEqual(results.find(r=>r.id==='send').error,{code:'POLICY_REJECTED',message:'Signal 翻译请求已取消'});await f.reg.close();});
test('路径、Host 与未授权事件受限',async t=>{const f=await setup(t);await assert.rejects(open(f.reg.url.replace('/signal','/other'),f.reg.token));await assert.rejects(open(f.reg.url,f.reg.token,{Host:'localhost:1'}));const ws=await hello(f.reg);assert.throws(()=>f.reg.notify('configuration',{revision:1,secret:'x'}));const done=closed(ws);send(ws,{type:'request',id:'a',method:'execute',params:{}});await done;});

test('当前会话身份绑定认证账号，退出会话可清空上下文', async t => {
  const f = await setup(t), contexts = [];
  f.bridge.onContext = (...args) => contexts.push(args);
  const ws = await hello(f.reg);
  send(ws, { type: 'context', conversationId: 'conversation-1', conversationTitle: '测试会话', conversationType: 'private' });
  send(ws, { type: 'context', conversationId: '', conversationTitle: '', conversationType: 'unknown' });
  const reply = message(ws);
  send(ws, { type: 'request', id: 'sync-context', method: 'cancel', params: { requestId: 'sync-context' } });
  await reply;
  assert.deepEqual(contexts, [
    ['a', { conversationId: 'conversation-1', conversationTitle: '测试会话', conversationType: 'private' }],
    ['a', { conversationId: '', conversationTitle: '', conversationType: 'unknown' }]
  ]);
  const done = closed(ws);
  send(ws, { type: 'context', conversationId: 'c', conversationTitle: 'x', conversationType: 'unknown', accountId: 'other' });
  await done;
});

test('shutdown quiesces requests and revokes reconnects while preserving a queued shutdown frame', async t => {
  const f = await setup(t), ws = await hello(f.reg);
  let calls = 0;
  f.s.request = async () => { calls++; return { text: 'unexpected' }; };
  const peer = f.bridge.registrations.get('a').socket;
  peer._socket.cork();
  const event = message(ws);
  f.reg.quiesce();
  f.reg.notify('shutdown');
  await assert.rejects(open(f.reg.url, f.reg.token));
  send(ws, { type: 'request', id: 'late', method: 'translate', params: { requestId: 'late' } });
  // Ping is answered by ws itself and confirms the late application frame was processed.
  const pong = new Promise(resolve => ws.once('pong', resolve));
  ws.ping();
  peer._socket.uncork();
  await pong;
  assert.deepEqual(await event, { type: 'event', name: 'shutdown' });
  assert.equal(calls, 0);
  assert.equal(f.s.invalidated, 1);
  await f.reg.close();
});
