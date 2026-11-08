'use strict';
const fs=require('node:fs'),path=require('node:path');
const {performance}=require('node:perf_hooks');
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const {renameFileSync}=require('./atomic-file.cjs');

function directFile(file,directory){
  if(typeof file!=='string'||!path.isAbsolute(file)||path.dirname(path.resolve(file))!==directory)throw Object.assign(new Error('本地写入文件必须直接位于指定目录'),{code:'ATOMIC_IO_INPUT'});
  return path.resolve(file);
}

if(!isMainThread){
  const directory=path.resolve(workerData.directory);
  parentPort.on('message',request=>{
    try{
      if(!Number.isSafeInteger(request?.id)||request.id<1)throw Object.assign(new Error('本地文件写入请求无效'),{code:'ATOMIC_IO_INPUT'});
      const json=Object.hasOwn(request,'json'),serialized=json?JSON.stringify(request.json,null,request.compact?0:2):request.serialized;
      if(typeof serialized!=='string')throw Object.assign(new Error('本地文件写入请求无效'),{code:'ATOMIC_IO_INPUT'});
      if(Buffer.byteLength(serialized,'utf8')>64*1024*1024)throw Object.assign(new Error(json?'本地 JSON 数据超过64 MiB，未写入文件':'本地文件写入请求无效'),{code:json?'ATOMIC_JSON_TOO_LARGE':'ATOMIC_IO_INPUT'});
      const file=directFile(request.file,directory),primary=request.primaryFile===undefined?null:directFile(request.primaryFile,directory),temporary=file+'.tmp';
      if(primary&&!fs.statSync(primary).isFile())throw new Error('本地配置文件已变化，未保存导航状态');
      const write=()=>{
        if(!request.durable){fs.writeFileSync(temporary,serialized,'utf8');return;}
        const descriptor=fs.openSync(temporary,'w');
        try{fs.writeFileSync(descriptor,serialized,'utf8');fs.fsyncSync(descriptor);}finally{fs.closeSync(descriptor);}
      };
      try{write();}
      catch(error){
        if(error.code!=='ENOENT')throw error;
        // Existing directories need no metadata mutation on every hot write.
        // Keep first-use/deleted-cache-directory recovery, only for ENOENT.
        fs.mkdirSync(directory,{recursive:true});
        if(primary&&!fs.statSync(primary).isFile())throw new Error('本地配置文件已变化，未保存导航状态');
        write();
      }
      if(request.backup&&fs.existsSync(file))fs.copyFileSync(file,file+'.bak');
      renameFileSync(temporary,file);
      parentPort.postMessage({type:'result',id:request.id,ok:true});
    }catch(error){parentPort.postMessage({type:'result',id:request?.id,ok:false,error:{message:error.message,code:error.code}});}
  });
  parentPort.postMessage({type:'ready'});
}

class AtomicWriter {
  constructor(directory){this.directory=path.resolve(directory);this.worker=null;this.ready=null;this.pending=new Map();this.sequence=0;this.closed=false;this.failure=null;this.closeTask=null;this.startupMs=null;}
  prepare(){
    if(this.closed)return Promise.reject(Object.assign(new Error('本地文件写入器已关闭'),{code:'ATOMIC_WRITER_CLOSED'}));
    if(this.failure)return Promise.reject(this.failure);
    if(this.ready)return this.ready;
    const started=performance.now();let resolveReady,rejectReady,worker;
    this.ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});
    const fail=cause=>{
      if(this.failure)return;
      const uncertain=this.pending.size>0;
      const error=Object.assign(new Error(uncertain?'本地文件写入器已异常退出，磁盘结果未确定，请重启软件核对保存结果':'本地文件写入器无法运行，请重启软件'),{code:uncertain?'ATOMIC_IO_UNKNOWN':'ATOMIC_WRITER_FAILED',uncertain,cause});
      this.failure=error;rejectReady(error);
      for(const task of this.pending.values())task.reject(error);
      this.pending.clear();worker?.unref();
    };
    try{worker=new Worker(__filename,{workerData:{directory:this.directory}});this.worker=worker;}
    catch(error){fail(error);return this.ready;}
    worker.on('message',message=>{
      if(this.failure)return;
      if(message?.type==='ready'){this.startupMs=performance.now()-started;resolveReady({startupMs:this.startupMs});if(!this.pending.size)worker.unref();return;}
      const task=message?.type==='result'&&this.pending.get(message.id);
      if(!task){fail(new Error('本地文件写入器响应无效'));return;}
      this.pending.delete(message.id);
      if(message.ok===true)task.resolve();
      else task.reject(Object.assign(new Error(message.error?.message||'本地文件保存失败'),{code:message.error?.code}));
      if(!this.pending.size)worker.unref();
    });
    worker.on('error',fail);
    worker.on('exit',code=>{this.worker=null;if(!this.closed||this.pending.size)fail(new Error('本地文件写入线程退出：'+code));});
    return this.ready;
  }
  replaceJSON(file,value,options={}){return this.replace(file,value,{...options,json:true});}
  async replace(file,value,{primaryFile,json=false,durable=false,backup=false,compact=false}={}){
    await this.prepare();
    if(this.closed)throw Object.assign(new Error('本地文件写入器已关闭'),{code:'ATOMIC_WRITER_CLOSED'});
    if(this.failure)throw this.failure;
    const id=++this.sequence,worker=this.worker;let task;
    const promise=new Promise((resolve,reject)=>{task={resolve,reject};this.pending.set(id,task);});task.promise=promise;
    worker.ref();
    // postMessage still clones the snapshot; JSON encoding runs in the worker.
    try{worker.postMessage({id,file,...(json?{json:value}:{serialized:value}),primaryFile,durable,backup,compact});}
    catch(error){this.pending.delete(id);task.reject(error);if(!this.pending.size)worker.unref();}
    return promise;
  }
  close(){
    this.closed=true;
    if(!this.closeTask)this.closeTask=(async()=>{
      const tasks=[...this.pending.values()].map(task=>task.promise);if(this.ready)tasks.push(this.ready);
      const results=await Promise.allSettled(tasks);
      if(this.worker)await this.worker.terminate();
      const failed=results.find(result=>result.status==='rejected');if(failed)throw failed.reason;
    })();
    return this.closeTask;
  }
}
if(isMainThread)module.exports={AtomicWriter};
