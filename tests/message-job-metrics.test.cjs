'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {MessageJobMetrics}=require('../src/message-job-metrics.cjs');
const {MessageJobs}=require('../src/message-jobs.cjs');
function harness(){let clock=0,callback,enabled=0,cleared=0;const loop={max:25e6,enable(){enabled++;},disable(){enabled--;},reset(){}};return {metrics:new MessageJobMetrics({now:()=>clock,memory:()=>({rss:2048,heapUsed:1024}),cpu:previous=>previous?{user:1000,system:0}:{user:1,system:0},loop,setTimer:fn=>{callback=fn;return 7;},clearTimer:id=>{assert.equal(id,7);cleared++;}}),advance:value=>clock+=value,tick:()=>callback(),counts:()=>({enabled,cleared})};}
test('阶段计时仅保留固定数值字段，统计完整且样本有界',()=>{
  const {metrics}=harness();for(let i=0;i<205;i++)metrics.record({phase:'read-verify',durationMs:2,bytes:4,cacheHit:true,readSkipped:true,text:'must-not-cross',ownerId:'private'});
  const snapshot=metrics.snapshot();assert.equal(snapshot.samples.length,200);assert.equal(snapshot.phases['read-verify'].count,205);assert.equal(snapshot.phases['read-verify'].totalMs,410);assert.equal(snapshot.phases['read-verify'].readSkips,205);assert.ok(!JSON.stringify(snapshot).includes('private'));snapshot.phases['read-verify'].count=0;assert.equal(metrics.snapshot().phases['read-verify'].count,205);
  assert.throws(()=>metrics.record({phase:'arbitrary',durationMs:1}));assert.throws(()=>metrics.record({phase:'binding',durationMs:-1}));
});
test('仅实际任务运行时采资源，停止后清理定时器并保留末次峰值',()=>{
  const h=harness();h.metrics.setActive(true);h.metrics.setActive(true);assert.deepEqual(h.counts(),{enabled:1,cleared:0});h.advance(100);h.tick();h.advance(100);h.metrics.close();assert.deepEqual(h.counts(),{enabled:0,cleared:1});assert.equal(h.metrics.snapshot().active,false);assert.equal(h.metrics.snapshot().resources.maxRssBytes,2048);assert.equal(h.metrics.snapshot().resources.maxMainLoopDelayMs,25);assert.equal(h.metrics.snapshot().resources.maxProcessCpuPercent,1);h.metrics.close();assert.deepEqual(h.counts(),{enabled:0,cleared:1});
});

test('对象计时包含两次身份核对和落盘，并与配置间隔、剩余等待分别报告',async t=>{
  let clock=1000,measuring=false;const {metrics}=harness();
  const manager=new MessageJobs({storage:{load:()=>({version:1,jobs:[]}),save:async()=>{if(measuring)clock+=10;}},
    now:()=>clock,timingNow:()=>clock,random:()=>0,setTimer:()=>({unref(){}}),clearTimer(){},
    getBinding:async accountId=>{clock+=300;return{accountId,platform:'whatsapp',ownerId:'public-owner',ready:true};},
    execute:async()=>{clock+=50;return{submitted:true};},onTiming:value=>{if(measuring)metrics.record(value);}});
  t.after(()=>manager.close());
  const job=await manager.create({accountId:'public-account',platform:'whatsapp',ownerId:'public-owner',targets:['public-one','public-two'],messageList:['Public timing test'],stepMin:1,stepMax:1});
  await manager.resume(job.id);measuring=true;await manager.tick();
  const phases=metrics.snapshot().phases;
  assert.equal(phases['interval-configured'].totalMs,1000);
  assert.equal(phases['interval-remaining'].totalMs,690);
  assert.equal(phases['dispatch-overdue'].totalMs,0);
  assert.equal(phases['target-prepare'].totalMs,610);
  assert.equal(phases['target-finalize'].totalMs,10);
  assert.equal(phases['target-cycle'].totalMs,670);
  assert.equal(phases['state-save'].count,2);assert.equal(phases['state-save'].totalMs,20);
  // Next-start waiting is measured after the first binding and durable intent.
  // It overlaps the remaining work; adding it to target-cycle double-counts.
  assert.equal(300+10+phases['interval-remaining'].totalMs,1000);
  assert.equal(manager.find(job.id).nextRunAt,2000);
  measuring=false;
});

test('发送结束后的迟到调度单独报告，计时观察失败不能改变提交和错误语义',async t=>{
  let clock=1000,observe=false,throwTiming=false,calls=0;const samples=[];
  const manager=new MessageJobs({storage:{load:()=>({version:1,jobs:[]}),save(){}},now:()=>clock,timingNow:()=>clock,
    setTimer:()=>({unref(){}}),clearTimer(){},random:()=>0,
    getBinding:accountId=>({accountId,platform:'whatsapp',ownerId:'public-owner',ready:true}),
    execute:async()=>{calls++;return{submitted:false,code:'public-rejection'};},
    onTiming:value=>{if(throwTiming)throw Error('public observer error');if(observe)samples.push(value);}});
  t.after(()=>manager.close());
  const job=manager.create({accountId:'public-account',platform:'whatsapp',ownerId:'public-owner',targets:['public-one','public-two','public-three'],messageList:['Public timing test'],stepMin:1,stepMax:1});
  manager.resume(job.id);observe=true;clock+=250;await manager.tick();
  assert.equal(samples.find(value=>value.phase==='dispatch-overdue').durationMs,250);
  assert.equal(manager.find(job.id).members[0].status,'fail');assert.equal(calls,1);
  clock+=1000;throwTiming=true;await manager.tick();
  assert.equal(manager.find(job.id).members[1].status,'fail');assert.equal(calls,2);
  assert.equal(manager.observerError,'timing-observer-failed');
});

test('第二次身份核对失败时准备与失败落盘计时不重复，执行器仍不调用',async t=>{
  let clock=1000,bindingCalls=0,measuring=false;const samples=[];
  const manager=new MessageJobs({storage:{load:()=>({version:1,jobs:[]}),save:async()=>{if(measuring)clock+=10;}},
    now:()=>clock,timingNow:()=>clock,setTimer:()=>({unref(){}}),clearTimer(){},random:()=>0,
    getBinding:async accountId=>{clock+=100;return{accountId,platform:'whatsapp',ownerId:++bindingCalls===1?'public-owner':'changed-owner',ready:true};},
    execute:()=>assert.fail('Changed owner must not submit'),onTiming:value=>{if(measuring)samples.push(value);}});
  t.after(()=>manager.close());
  const job=await manager.create({accountId:'public-account',platform:'whatsapp',ownerId:'public-owner',targets:['public-one','public-two'],messageList:['Public timing test'],stepMin:1,stepMax:1});
  await manager.resume(job.id);measuring=true;await manager.tick();
  const duration=phase=>samples.find(value=>value.phase===phase)?.durationMs;
  assert.equal(duration('target-prepare'),210);assert.equal(duration('target-finalize'),10);assert.equal(duration('target-cycle'),220);
  assert.equal(manager.find(job.id).members[0].reasonCode,'binding-changed');measuring=false;
});
