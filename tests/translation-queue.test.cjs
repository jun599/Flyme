'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {TranslationQueue,parkTranslation}=require('../src/translation-queue.cjs');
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

test('跨账号待执行翻译保留手动、新消息、历史优先级，不抢占在途任务且同级FIFO',async()=>{
  const queue=new TranslationQueue({limit:1,receivingLimit:1}),started=[],ops=new Map(),jobs=[];
  const add=(name,priority)=>jobs.push(queue.run({name},'incoming',()=>{started.push(name);const op=deferred();ops.set(name,op);return op.promise;},{priority}));
  add('active-history','history');add('history','history');add('new-1','new');add('manual-1','manual');add('manual-2','manual');add('new-2','new');
  assert.deepEqual(started,['active-history']);
  for(const name of ['active-history','manual-1','manual-2','new-1','new-2','history']){assert.equal(started.at(-1),name);ops.get(name).resolve(name);await new Promise(setImmediate);}
  await Promise.all(jobs);assert.deepEqual(started,['active-history','manual-1','manual-2','new-1','new-2','history']);
});

test('持续手动翻译最多越过已可运行旧任务八次，历史和新消息都有进展',async()=>{
  const queue=new TranslationQueue({limit:1,receivingLimit:1}),started=[],ops=new Map(),jobs=[];
  const add=(name,priority)=>jobs.push(queue.run({name},'incoming',()=>{started.push(name);const op=deferred();ops.set(name,op);return op.promise;},{priority}));
  add('active','history');add('history','history');add('new','new');for(let index=0;index<12;index++)add(`manual-${index}`,'manual');
  for(let index=0;index<15;index++){const name=started.at(-1);ops.get(name).resolve(name);await new Promise(setImmediate);}
  await Promise.all(jobs);
  assert.deepEqual(started.slice(0,11),['active',...Array.from({length:8},(_,index)=>`manual-${index}`),'history','new']);
  assert.equal(new Set(started).size,15);assert.equal(queue.jobs.size,0);
});

test('高优先级账号已满时其他账号继续，取消队列项不消耗槽或启动被取消任务',async()=>{
  const queue=new TranslationQueue({limit:2,receivingLimit:2,perAccount:1}),a={},b={},started=[],ops=new Map();
  const add=(owner,name,priority)=>queue.run(owner,'incoming',()=>{started.push(name);const op=deferred();ops.set(name,op);return op.promise;},{priority});
  const a1=add(a,'A1','history'),b1=add(b,'B1','history'),a2=add(a,'A2','manual'),h=add({},'H','history'),n=add({},'N','new');
  ops.get('B1').resolve();await b1;assert.deepEqual(started,['A1','B1','N']);
  ops.get('N').resolve();await n;assert.deepEqual(started,['A1','B1','N','H']);
  const rejected=assert.rejects(a2,/账号关闭/);queue.cancel(a,'账号关闭');await Promise.all([assert.rejects(a1,/账号关闭/),rejected]);
  assert.equal(queue.active(),1);assert.equal(started.includes('A2'),false);ops.get('A1').resolve();ops.get('H').resolve();await h;assert.equal(queue.active(),0);
});

test('队列和服务耗时分开累计，取消仅记录一次且不保存账号或消息',async()=>{
  let now=0;const queue=new TranslationQueue({limit:1,receivingLimit:1,now:()=>now}),first=deferred(),started=deferred();
  const a=queue.run({privateOwner:'must-not-record'},'incoming',()=>first.promise,{priority:'history'});
  now=10;const b=queue.run({},'incoming',()=>started.promise,{priority:'manual'});
  now=30;first.resolve('private-result');await a;
  now=50;started.resolve('private-result');await b;
  let metrics=queue.metrics();assert.deepEqual(metrics.history,{completed:1,failed:0,cancelled:0,queueMs:0,serviceMs:30,maxQueueMs:0,maxServiceMs:30});
  assert.deepEqual(metrics.manual,{completed:1,failed:0,cancelled:0,queueMs:20,serviceMs:20,maxQueueMs:20,maxServiceMs:20});
  const op=deferred(),owner={},controller=new AbortController();now=60;
  const c=queue.run(owner,'incoming',()=>op.promise,{priority:'new'});now=65;
  const d=queue.run({},'incoming',()=>assert.fail('cancelled queued'),{signal:controller.signal,priority:'history'});
  now=75;const cancelledD=assert.rejects(d,/stop waiting/);controller.abort(new Error('stop waiting'));await cancelledD;
  now=90;const cancelledC=assert.rejects(c,/stop active/);queue.cancel(owner,'stop active');await cancelledC;now=500;op.resolve('late');await new Promise(setImmediate);
  metrics=queue.metrics();assert.equal(metrics.new.cancelled,1);assert.equal(metrics.new.serviceMs,30);assert.equal(metrics.history.cancelled,1);assert.equal(metrics.history.queueMs,10);assert.equal(metrics.history.serviceMs,30);
  metrics.history.completed=999;assert.equal(queue.metrics().history.completed,1);assert.doesNotMatch(JSON.stringify(queue.metrics()),/private|must-not-record|stop active/);
});

test('无效队列类别或优先级明确拒绝，operation同步失败仍释放槽并计入服务失败',async()=>{
  let now=0;const queue=new TranslationQueue({now:()=>now});
  await assert.rejects(queue.run({},'unknown',()=>assert.fail('invalid kind')),/类别/);
  await assert.rejects(queue.run({},'incoming',()=>assert.fail('invalid priority'),{priority:'urgent'}),/优先级/);
  await assert.rejects(queue.run({},'incoming',()=>{now=4;throw Error('public failure');},{priority:'manual'}),/public failure/);
  assert.equal(queue.active(),0);assert.equal(queue.metrics().manual.failed,1);assert.equal(queue.metrics().manual.serviceMs,4);
});

test('满队列对高优先级明确拒绝且不挤掉旧项，腾出等待位后手动请求优先并全部完成',async()=>{
  const queue=new TranslationQueue({limit:1,receivingLimit:1,pendingLimit:2}),started=[],ops=new Map();
  const add=(name,priority='history')=>queue.run({},'incoming',()=>{started.push(name);const op=deferred();ops.set(name,op);return op.promise;},{priority});
  const active=add('active'),history1=add('history-1'),history2=add('history-2');
  await assert.rejects(add('rejected-manual','manual'),/队列已满/);
  await assert.rejects(queue.run({},'outgoing',()=>assert.fail('full outgoing must not start')),/队列已满/);
  assert.equal(queue.waiting.length,2);assert.equal(queue.jobs.size,3);
  ops.get('active').resolve();await active;
  const manual=add('manual','manual');assert.equal(queue.waiting.length,2);
  ops.get('history-1').resolve();await history1;assert.deepEqual(started,['active','history-1','manual']);
  ops.get('manual').resolve();await manual;ops.get('history-2').resolve();await history2;
  assert.deepEqual(started,['active','history-1','manual','history-2']);assert.equal(queue.jobs.size,0);assert.equal(queue.metrics().manual.completed,1);
});

test('Google 冷却让出账号和全局名额，恢复先等本账号名额，原操作只执行一次',async()=>{
  const account={},other={},continueAfterProbe=deferred(),hold=deferred(),otherHold=deferred();
  const queue=new TranslationQueue({limit:2,receivingLimit:2,perAccount:1});
  let originalSignal,runs=0,granted=false;
  const google=queue.run(account,'incoming',async signal=>{
    runs++;originalSignal=signal;
    await continueAfterProbe.promise;return '译文';
  });
  const same=queue.run(account,'incoming',()=>hold.promise);
  const background=queue.run(other,'incoming',()=>otherHold.promise);
  const resume=parkTranslation(originalSignal);
  assert.equal(parkTranslation(originalSignal),undefined);
  assert.equal(parkTranslation(new AbortController().signal),undefined);
  const resumed=resume().then(()=>{granted=true;});
  await Promise.resolve();assert.equal(granted,false);
  otherHold.resolve();await background;assert.equal(queue.active(),1);assert.equal(granted,false);
  hold.resolve();await same;await resumed;
  assert.equal(queue.active(account),1);assert.equal(runs,1);
  continueAfterProbe.resolve();assert.equal(await google,'译文');
  assert.equal(queue.jobs.size,0);assert.equal(parkTranslation(originalSignal),undefined);
});

test('冷却计入队列容量和等待耗时，第二次让位与继续正确累计且不重复记账',async()=>{
  let time=0,signal;
  const done=deferred(),q=new TranslationQueue({limit:1,pendingLimit:1,now:()=>time});
  const request=q.run({},'incoming',s=>{signal=s;return done.promise;});
  time=10;const resume=parkTranslation(signal);assert.equal(q.active(),0);
  await assert.rejects(q.run({},'incoming',()=>assert.fail('full')),/队列已满/);
  time=30;await resume();time=40;const secondResume=parkTranslation(signal);
  time=70;await secondResume();time=75;done.resolve('ok');await request;
  assert.deepEqual(q.metrics().history,{completed:1,failed:0,cancelled:0,serviceMs:25,queueMs:50,maxQueueMs:50,maxServiceMs:25});
});

test('已让位和等待重新准入的任务可分别取消且不能复活，退出释放所有预留',async()=>{
  const q=new TranslationQueue({limit:1,pendingLimit:2}),owner={},done=deferred(),hold=deferred();
  let signal;
  const first=q.run(owner,'incoming',s=>{signal=s;return done.promise;});
  const resume=parkTranslation(signal);
  const cancelled=assert.rejects(first,/失效/);
  q.cancel(owner,'失效');await cancelled;await assert.rejects(resume(),/失效/);
  const newer=q.run(owner,'incoming',s=>{signal=s;return done.promise;});
  const newerResume=parkTranslation(signal);
  const blocking=q.run({},'outgoing',()=>hold.promise);
  const pendingResume=newerResume();
  const closed=[newer,blocking,pendingResume].map(request=>assert.rejects(request,/退出/));
  q.close();await Promise.all(closed);
  done.resolve();hold.resolve();await new Promise(setImmediate);
  assert.equal(q.jobs.size,0);assert.equal(q.parked,0);assert.equal(q.active(),0);assert.equal(q.waiting.length,0);
  assert.equal(q.metrics().history.cancelled,2);
});
