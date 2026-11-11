'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {renameFileSync}=require('./atomic-file.cjs');
const {AtomicWriter}=require('./atomic-writer.cjs');

const MAX_CACHE_BYTES=64*1024*1024;
const bucketKey=(from,to)=>`${String(from).toLowerCase()}->${String(to).toLowerCase()}`;
class TranslationCache {
  constructor(file,writer=null,{onState=()=>{}}={}) {
    this.file=file||null;
    this.writer=writer;this.ownsWriter=false;this.queue=Promise.resolve();this.pending=new Set();this.closing=false;this.closeTask=null;
    this.buckets=Object.create(null);
    // Accepted display results are readable immediately. Only their durability
    // waits for the coalesced snapshot; strict setAsync callers retain their ACK.
    this.buffered=new Map();this.bufferedSerial=0;this.clearGeneration=0;this.bufferedTimer=null;this.bufferedTask=null;this.saveError=null;this.onState=onState;
    if(!this.file||!fs.existsSync(this.file))return;
    try {
      if(fs.statSync(this.file).size>MAX_CACHE_BYTES)throw Error('文件超过64 MiB，未截断或清空');
      const value=JSON.parse(fs.readFileSync(this.file,'utf8'));
      if(!value||typeof value!=='object'||Array.isArray(value))throw Error('语言缓存格式无效');
      for(const [key,entries] of Object.entries(value)) {
        if(!/^[a-z][a-z0-9-]*->[a-z][a-z0-9-]*$/i.test(key)||!entries||typeof entries!=='object'||Array.isArray(entries))throw Error('语言缓存条目无效');
        const bucket=Object.create(null);
        for(const [original,translated] of Object.entries(entries)) {
          if(!original.trim()||typeof translated!=='string'||!translated.trim())throw Error('译文缓存条目无效');
          bucket[original]=translated;
        }
        this.buckets[key.toLowerCase()]=bucket;
      }
    } catch(error) {throw Error(`本地译文缓存无法读取，已保留原文件：${error.message}`);}
  }
  get(from,to,text) {const key=bucketKey(from,to);return this.buffered.get(key)?.get(text)?.result??this.buckets[key]?.[text];}
  entryKey(from,to,text,result) {
    if(typeof text!=='string'||!text.trim()||typeof result!=='string'||!result.trim())throw Error('译文缓存文本无效');
    const key=bucketKey(from,to);
    if(!/^[a-z][a-z0-9-]*->[a-z][a-z0-9-]*$/i.test(key))throw Error('译文缓存语言无效');
    return key;
  }
  snapshot(includeBuffered=true) {
    const next=Object.assign(Object.create(null),this.buckets);
    if(includeBuffered)for(const [key,entries]of this.buffered){const bucket=Object.assign(Object.create(null),next[key]);for(const [text,entry]of entries)bucket[text]=entry.result;next[key]=bucket;}
    return next;
  }
  nextEntry(from,to,text,result,serial=Infinity,includeBuffered=true) {
    const key=this.entryKey(from,to,text,result),next=this.snapshot(includeBuffered),newer=includeBuffered?this.buffered.get(key)?.get(text):null;
    next[key]=Object.assign(Object.create(null),next[key],{[text]:newer?.serial>serial?newer.result:result});return next;
  }
  set(from,to,text,result) {this.commit(this.nextEntry(from,to,text,result));}
  clear() {this.commit(Object.create(null));}
  serialize(next) {
    const text=JSON.stringify(next,null,2);
    if(Buffer.byteLength(text)>MAX_CACHE_BYTES)throw Error('本地译文缓存超过64 MiB，未截断或清空，请清除译文缓存后重试');
    return text;
  }
  assertWritable() {
    if(this.closing)throw Object.assign(new Error('译文缓存已关闭'),{code:'CACHE_CLOSED'});
  }
  commit(next) {
    this.assertWritable();
    if(this.pending.size||this.buffered.size)throw Object.assign(new Error('译文缓存正在保存，请稍后重试'),{code:'CACHE_BUSY'});
    if(this.file) {
      const text=this.serialize(next);
      fs.mkdirSync(path.dirname(this.file),{recursive:true});
      const temporary=this.file+'.tmp';
      try {fs.writeFileSync(temporary,text,'utf8');renameFileSync(temporary,this.file);}
      catch(error){throw Error(`本地译文缓存保存失败：${error.code||'WRITE_FAILED'}`);}
    }
    this.buckets=next;
  }
  async writeSnapshot(next) {
    if(this.file){
        if(!this.writer){this.writer=new AtomicWriter(path.dirname(path.resolve(this.file)));this.ownsWriter=true;}
        try{await this.writer.replaceJSON(path.resolve(this.file),next);}
        catch(error){
          if(error.code==='ATOMIC_JSON_TOO_LARGE')throw new Error('本地译文缓存超过64 MiB，未截断或清空，请清除译文缓存后重试',{cause:error});
          throw Object.assign(new Error(`本地译文缓存保存失败：${error.code||'WRITE_FAILED'}${error.uncertain?'，磁盘结果未确定，请重启核对':''}`,{cause:error}),{code:error.code,uncertain:error.uncertain===true});
        }
    }
  }
  bufferedRows(maxSerial=Infinity) {return [...this.buffered].flatMap(([key,entries])=>[...entries].filter(([,entry])=>entry.serial<=maxSerial).map(([text,entry])=>({key,text,serial:entry.serial})));}
  acceptSnapshot(next,rows) {
    this.buckets=next;
    for(const {key,text,serial}of rows){const entries=this.buffered.get(key);if(entries?.get(text)?.serial===serial)entries.delete(text);if(entries?.size===0)this.buffered.delete(key);}
    if(this.saveError){this.saveError=null;this.onState(null);}
  }
  task(operation) {
    const task=this.queue.then(operation);
    this.pending.add(task);task.then(()=>this.pending.delete(task),()=>this.pending.delete(task));
    this.queue=task.then(()=>undefined,()=>undefined);
    return task;
  }
  enqueue(update,isCurrent,{includeBuffered=true,maxBufferedSerial=this.bufferedSerial}={}) {
    this.assertWritable();const generation=this.clearGeneration;
    return this.task(async()=>{
      if(isCurrent&&!isCurrent())throw new Error('缓存写入所属页面、配置或重译已变化');
      // A pre-clear operation must not consume entries accepted after clear.
      const include=includeBuffered&&generation===this.clearGeneration,rows=include?this.bufferedRows(maxBufferedSerial):[],next=update(include);
      await this.writeSnapshot(next);this.acceptSnapshot(next,rows);
    });
  }
  scheduleBuffered() {
    if(!this.file||this.bufferedTimer||this.bufferedTask||this.closing)return;
    this.bufferedTimer=setTimeout(()=>{this.bufferedTimer=null;this.flushBuffered().catch(()=>{});},1000);this.bufferedTimer.unref();
  }
  cancelBufferedTimer() {if(this.bufferedTimer)clearTimeout(this.bufferedTimer);this.bufferedTimer=null;}
  remember(from,to,text,result) {
    this.assertWritable();const key=this.entryKey(from,to,text,result);
    let entries=this.buffered.get(key);if(!entries){entries=new Map();this.buffered.set(key,entries);}
    entries.set(text,{result,serial:++this.bufferedSerial});if(this.file)this.scheduleBuffered();
  }
  flushBuffered() {
    this.cancelBufferedTimer();if(this.bufferedTask)return this.bufferedTask;
    if(!this.buffered.size)return Promise.resolve();
    const generation=this.clearGeneration,maxBufferedSerial=this.bufferedSerial,task=this.task(async()=>{
      if(generation!==this.clearGeneration||!this.buffered.size)return;
      // A queued save may include a newer result, but cannot remove its overlay:
      // older strict work behind this save still needs that ordering protection.
      const rows=this.bufferedRows(maxBufferedSerial);if(!rows.length)return;
      const next=this.snapshot();
      try{await this.writeSnapshot(next);this.acceptSnapshot(next,rows);}
      catch(error){this.saveError=error;this.onState(error);throw error;}
    });
    this.bufferedTask=task;
    task.then(()=>{this.bufferedTask=null;if(this.buffered.size)this.scheduleBuffered();},()=>{this.bufferedTask=null;});
    return task;
  }
  setAsync(from,to,text,result,isCurrent) {
    this.assertWritable();const serial=++this.bufferedSerial;
    return this.enqueue(include=>this.nextEntry(from,to,text,result,serial,include),isCurrent);
  }
  clearAsync() {
    this.assertWritable();this.clearGeneration++;this.cancelBufferedTimer();this.buffered.clear();
    return this.enqueue(()=>Object.create(null),undefined,{includeBuffered:false});
  }
  async flush() {
    this.cancelBufferedTimer();
    const results=await Promise.allSettled([...this.pending]);
    const failed=results.find(result=>result.status==='rejected');if(failed)throw failed.reason;
    while(this.buffered.size)await this.flushBuffered();
  }
  close() {
    this.closing=true;
    if(!this.closeTask)this.closeTask=(async()=>{
      const results=await Promise.allSettled([this.flush()]);
      if(this.ownsWriter)results.push(...await Promise.allSettled([this.writer.close()]));
      const failed=results.find(result=>result.status==='rejected');if(failed)throw failed.reason;
    })();
    return this.closeTask;
  }
}
module.exports={TranslationCache,bucketKey};
