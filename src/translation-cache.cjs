'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {renameFileSync}=require('./atomic-file.cjs');
const {AtomicWriter}=require('./atomic-writer.cjs');

const MAX_CACHE_BYTES=64*1024*1024;
const bucketKey=(from,to)=>`${String(from).toLowerCase()}->${String(to).toLowerCase()}`;
class TranslationCache {
  constructor(file,writer=null) {
    this.file=file||null;
    this.writer=writer;this.ownsWriter=false;this.queue=Promise.resolve();this.pending=new Set();this.closing=false;this.closeTask=null;
    this.buckets=Object.create(null);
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
  get(from,to,text) {return this.buckets[bucketKey(from,to)]?.[text];}
  nextEntry(from,to,text,result) {
    if(typeof text!=='string'||!text.trim()||typeof result!=='string'||!result.trim())throw Error('译文缓存文本无效');
    const key=bucketKey(from,to);
    if(!/^[a-z][a-z0-9-]*->[a-z][a-z0-9-]*$/i.test(key))throw Error('译文缓存语言无效');
    const previous=this.buckets[key],bucket=Object.assign(Object.create(null),previous,{[text]:result});
    return Object.assign(Object.create(null),this.buckets,{[key]:bucket});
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
    if(this.pending.size)throw Object.assign(new Error('译文缓存正在保存，请稍后重试'),{code:'CACHE_BUSY'});
    if(this.file) {
      const text=this.serialize(next);
      fs.mkdirSync(path.dirname(this.file),{recursive:true});
      const temporary=this.file+'.tmp';
      try {fs.writeFileSync(temporary,text,'utf8');renameFileSync(temporary,this.file);}
      catch(error){throw Error(`本地译文缓存保存失败：${error.code||'WRITE_FAILED'}`);}
    }
    this.buckets=next;
  }
  enqueue(update,isCurrent) {
    this.assertWritable();
    const task=this.queue.then(async()=>{
      if(isCurrent&&!isCurrent())throw new Error('缓存写入所属页面、配置或重译已变化');
      const next=update();
      if(this.file){
        if(!this.writer){this.writer=new AtomicWriter(path.dirname(path.resolve(this.file)));this.ownsWriter=true;}
        try{await this.writer.replaceJSON(path.resolve(this.file),next);}
        catch(error){
          if(error.code==='ATOMIC_JSON_TOO_LARGE')throw new Error('本地译文缓存超过64 MiB，未截断或清空，请清除译文缓存后重试',{cause:error});
          throw Object.assign(new Error(`本地译文缓存保存失败：${error.code||'WRITE_FAILED'}${error.uncertain?'，磁盘结果未确定，请重启核对':''}`,{cause:error}),{code:error.code,uncertain:error.uncertain===true});
        }
      }
      this.buckets=next;
    });
    this.pending.add(task);task.then(()=>this.pending.delete(task),()=>this.pending.delete(task));
    this.queue=task.then(()=>undefined,()=>undefined);
    return task;
  }
  setAsync(from,to,text,result,isCurrent) {return this.enqueue(()=>this.nextEntry(from,to,text,result),isCurrent);}
  clearAsync() {return this.enqueue(()=>Object.create(null));}
  async flush() {
    const results=await Promise.allSettled([...this.pending]);
    const failed=results.find(result=>result.status==='rejected');if(failed)throw failed.reason;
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
