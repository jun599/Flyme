'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {MessageJobMetrics}=require('../src/message-job-metrics.cjs');
function harness(){let clock=0,callback,enabled=0,cleared=0;const loop={max:25e6,enable(){enabled++;},disable(){enabled--;},reset(){}};return {metrics:new MessageJobMetrics({now:()=>clock,memory:()=>({rss:2048,heapUsed:1024}),cpu:previous=>previous?{user:1000,system:0}:{user:1,system:0},loop,setTimer:fn=>{callback=fn;return 7;},clearTimer:id=>{assert.equal(id,7);cleared++;}}),advance:value=>clock+=value,tick:()=>callback(),counts:()=>({enabled,cleared})};}
test('阶段计时仅保留固定数值字段，统计完整且样本有界',()=>{
  const {metrics}=harness();for(let i=0;i<205;i++)metrics.record({phase:'read-verify',durationMs:2,bytes:4,cacheHit:true,readSkipped:true,text:'must-not-cross',ownerId:'private'});
  const snapshot=metrics.snapshot();assert.equal(snapshot.samples.length,200);assert.equal(snapshot.phases['read-verify'].count,205);assert.equal(snapshot.phases['read-verify'].totalMs,410);assert.equal(snapshot.phases['read-verify'].readSkips,205);assert.ok(!JSON.stringify(snapshot).includes('private'));snapshot.phases['read-verify'].count=0;assert.equal(metrics.snapshot().phases['read-verify'].count,205);
  assert.throws(()=>metrics.record({phase:'arbitrary',durationMs:1}));assert.throws(()=>metrics.record({phase:'binding',durationMs:-1}));
});
test('仅实际任务运行时采资源，停止后清理定时器并保留末次峰值',()=>{
  const h=harness();h.metrics.setActive(true);h.metrics.setActive(true);assert.deepEqual(h.counts(),{enabled:1,cleared:0});h.advance(100);h.tick();h.advance(100);h.metrics.close();assert.deepEqual(h.counts(),{enabled:0,cleared:1});assert.equal(h.metrics.snapshot().active,false);assert.equal(h.metrics.snapshot().resources.maxRssBytes,2048);assert.equal(h.metrics.snapshot().resources.maxMainLoopDelayMs,25);assert.equal(h.metrics.snapshot().resources.maxProcessCpuPercent,1);h.metrics.close();assert.deepEqual(h.counts(),{enabled:0,cleared:1});
});
