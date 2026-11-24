'use strict';
const {performance,monitorEventLoopDelay}=require('node:perf_hooks');
const PHASES=new Set(['interval-configured','interval-remaining','dispatch-overdue','target-cycle','target-prepare','target-finalize','state-save','media-queue','binding','target-total','read-verify','media-transfer','native-prepare','durable-intent','native-submit','durable-ack']);

// Bounded local diagnostic numbers only: no recipients, message text or keys.
class MessageJobMetrics {
  constructor({now=()=>performance.now(),memory=()=>process.memoryUsage(),cpu=previous=>process.cpuUsage(previous),loop=monitorEventLoopDelay({resolution:20}),setTimer=setInterval,clearTimer=clearInterval}={}){
    Object.assign(this,{now,memory,cpu,loop,setTimer,clearTimer});this.phases={};this.samples=[];this.timer=null;this.lastCpu=null;this.lastAt=0;this.resources={samples:0,maxRssBytes:0,maxHeapUsedBytes:0,maxProcessCpuPercent:0,maxMainLoopDelayMs:0};
  }
  record(value){
    if(!PHASES.has(value.phase)||!Number.isFinite(value.durationMs)||value.durationMs<0)throw new Error('任务阶段计时无效');
    const sample={phase:value.phase,durationMs:value.durationMs};
    for(const name of ['cacheHit','readSkipped'])if(typeof value[name]==='boolean')sample[name]=value[name];
    if(Number.isSafeInteger(value.bytes)&&value.bytes>=0)sample.bytes=value.bytes;
    const aggregate=this.phases[sample.phase]??={count:0,totalMs:0,maxMs:0,cacheHits:0,readSkips:0,bytes:0};
    aggregate.count++;aggregate.totalMs+=sample.durationMs;aggregate.maxMs=Math.max(aggregate.maxMs,sample.durationMs);aggregate.cacheHits+=sample.cacheHit===true?1:0;aggregate.readSkips+=sample.readSkipped===true?1:0;aggregate.bytes+=sample.bytes??0;
    this.samples.push(sample);if(this.samples.length>200)this.samples.shift();
  }
  sample(){
    const at=this.now(),elapsed=at-this.lastAt,usage=this.cpu(this.lastCpu),memory=this.memory();this.lastCpu=this.cpu();this.lastAt=at;
    const cpuPercent=elapsed>0?(usage.user+usage.system)/1000/elapsed*100:0;
    this.resources.samples++;this.resources.maxRssBytes=Math.max(this.resources.maxRssBytes,memory.rss);this.resources.maxHeapUsedBytes=Math.max(this.resources.maxHeapUsedBytes,memory.heapUsed);this.resources.maxProcessCpuPercent=Math.max(this.resources.maxProcessCpuPercent,cpuPercent);this.resources.maxMainLoopDelayMs=Math.max(this.resources.maxMainLoopDelayMs,Number.isFinite(this.loop.max)?this.loop.max/1e6:0);this.loop.reset();
  }
  setActive(active){
    if(active&&this.timer===null){this.lastAt=this.now();this.lastCpu=this.cpu();this.loop.reset();this.loop.enable();this.timer=this.setTimer(()=>this.sample(),1000);this.timer?.unref?.();}
    else if(!active&&this.timer!==null){this.sample();this.clearTimer(this.timer);this.timer=null;this.loop.disable();}
  }
  snapshot(){if(this.timer!==null)this.sample();return {active:this.timer!==null,phases:structuredClone(this.phases),samples:this.samples.map(value=>({...value})),resources:{...this.resources},scope:'Main process CPU/RSS and loop delay; guest process resources require a separate workload capture.'};}
  close(){this.setActive(false);}
}
module.exports={MessageJobMetrics};
