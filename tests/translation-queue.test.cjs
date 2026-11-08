'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {TranslationQueue}=require('../src/translation-queue.cjs');
const {translate}=require('../src/core.cjs');
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};

test('本地队列限制接收并发、给发送留位，先到的可运行任务有序且发送不被历史堵住',async()=>{
  const queue=new TranslationQueue({limit:3,receivingLimit:2,perAccount:2}),a={},b={},c={},d={},started=[],ops=[];
  const add=(owner,kind,name)=>queue.run(owner,kind,()=>{started.push(name);const op=deferred();ops.push(op);return op.promise;});
  const jobs=[add(a,'incoming','A1'),add(a,'incoming','A2'),add(b,'incoming','B1'),add(c,'outgoing','C'),add(d,'outgoing','D')];
  assert.deepEqual(started,['A1','A2','C']);assert.equal(queue.active(),3);ops[0].resolve('A1');await jobs[0];assert.deepEqual(started,['A1','A2','C','D']);
  ops[1].resolve('A2');await jobs[1];assert.deepEqual(started,['A1','A2','C','D','B1']);
  ops[2].resolve('C');ops[3].resolve('D');ops[4].resolve('B1');await Promise.all(jobs);assert.equal(queue.jobs.size,0);
});
test('旧epoch取消立即释放槽位；无视取消的旧Promise晚到不能减少新任务槽或回写结果',async()=>{
  const queue=new TranslationQueue(),owner={},old=[deferred(),deferred()],signals=[];
  const first=queue.run(owner,'incoming',s=>{signals.push(s);return old[0].promise;}),second=queue.run(owner,'incoming',s=>{signals.push(s);return old[1].promise;});
  const rejected=Promise.all([assert.rejects(first,/变化/),assert.rejects(second,/变化/)]);queue.cancel(owner);await rejected;assert.ok(signals.every(s=>s.aborted));assert.equal(queue.active(owner),0);
  const fresh=[deferred(),deferred()],a=queue.run(owner,'incoming',()=>fresh[0].promise),b=queue.run(owner,'incoming',()=>fresh[1].promise);assert.equal(queue.active(owner),2);
  old.forEach(op=>op.resolve('Must ignore'));await Promise.resolve();assert.equal(queue.active(owner),2);fresh.forEach(op=>op.resolve('Fresh'));await Promise.all([a,b]);assert.equal(queue.active(),0);
});
test('240条正常历史请求逐项等待而不丢弃，不设置120条每分钟假失败',async()=>{
  const queue=new TranslationQueue(),owner={},order=[];
  const results=await Promise.all(Array.from({length:240},(_,i)=>queue.run(owner,'incoming',async()=>{order.push(i);return i;})));
  assert.deepEqual(order,Array.from({length:240},(_,i)=>i));assert.deepEqual(results,order);assert.equal(queue.jobs.size,0);
});
test('等待容量有明确错误且退出取消全部任务，不自动重试或启动已取消等待项',async()=>{
  const queue=new TranslationQueue({limit:1,receivingLimit:1,perAccount:1,pendingLimit:2}),owner={},op=deferred(),started=[];
  const jobs=[1,2,3].map(i=>queue.run(owner,'incoming',()=>{started.push(i);return op.promise;}));
  await assert.rejects(queue.run(owner,'incoming',()=>assert.fail('Must not start')),/队列已满/);const rejected=jobs.map(p=>assert.rejects(p,/退出/));queue.close();await Promise.all(rejected);assert.deepEqual(started,[1]);assert.equal(queue.active(),0);assert.equal(queue.waiting.length,0);await assert.rejects(queue.run(owner,'incoming',()=>{}),/退出/);op.resolve('Late');
});
test('单项显式取消不取消同账号其他请求，同步抛错也释放槽位',async()=>{
  const queue=new TranslationQueue({limit:1,receivingLimit:1}),owner={},controller=new AbortController(),op=deferred(),first=queue.run(owner,'incoming',()=>op.promise),second=queue.run(owner,'incoming',()=>assert.fail('Cancelled queued item'),{signal:controller.signal});
  const rejected=assert.rejects(second,/public cancel/);controller.abort(new Error('public cancel'));await rejected;assert.equal(queue.active(),1);op.resolve('ok');await first;
  await assert.rejects(queue.run(owner,'incoming',()=>{throw Error('public sync failure');}),/public sync failure/);assert.equal(queue.active(),0);
});
test('Google/OpenAI/Libre HTTP串联取消信号，取消后不继续Google分片、不改成网络故障',async()=>{
  for(const provider of ['google','openai','libretranslate']){
    const controller=new AbortController();let calls=0,captured;
    const fetcher=(_url,options)=>{calls++;captured=options.signal;return new Promise((_resolve,reject)=>options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true}));};
    const pending=translate({provider,endpoint:'https://public.example/v1',model:'public-model'},{text:'public '.repeat(250),from:'en',to:'zh',signal:controller.signal},String,fetcher);
    const rejected=assert.rejects(pending,/public cancelled/);controller.abort(new Error('public cancelled'));await rejected;assert.equal(captured.aborted,true);assert.equal(calls,1);
  }
});
