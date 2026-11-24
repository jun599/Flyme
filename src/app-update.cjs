'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {spawn,execFile}=require('node:child_process');
const {promisify}=require('node:util');
const FEED='https://104.194.153.247/flyme/latest.json';
const powershell=()=>path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
const worker=()=>fs.readFileSync(path.join(__dirname,'update-install.ps1'),'utf8');
const command=script=>['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')];
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const updateCacheDirectory=(temp,directory)=>path.join(temp,'Flyme-updates',crypto.createHash('sha256').update(directory.toLowerCase()).digest('hex').slice(0,16));
function updateOwnsStartup(cacheDirectory){
  // Windows releases the worker's exclusive handle even after an abnormal exit.
  // An unlocked file from an earlier update does not block startup.
  let file;
  try{file=fs.openSync(path.join(cacheDirectory,'installing.lock'),'r');}
  catch(error){if(error.code==='ENOENT')return false;if(error.code==='EBUSY')return true;throw error;}
  fs.closeSync(file);return false;
}
function versionParts(value){
  if(typeof value!=='string'||value.length>64||!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value))throw Error('更新版本号无效');
  const parts=value.split('.').map(Number);if(!parts.every(Number.isSafeInteger))throw Error('更新版本号无效');return parts;
}
function validateLatest(value,currentVersion){
  const next=versionParts(value?.version),current=versionParts(currentVersion);
  const name=`Flyme-${value.version}-windows-x64-setup.exe`;
  if(value.platform!=='win32'||value.arch!=='x64'||value.packageType!=='installer'||value.url!==`downloads/${name}`||!Number.isSafeInteger(value.size)||value.size<2||value.size>1024**3||typeof value.sha256!=='string'||!/^[a-f0-9]{64}$/.test(value.sha256))throw Error('服务器更新信息无效，未下载安装包');
  const index=next.findIndex((part,i)=>part!==current[i]);
  return {...value,newer:index>=0&&next[index]>current[index],downloadURL:new URL(value.url,FEED).href};
}
async function readInstalled(directory,version){
  const script=worker()+String.raw`
try { Read-FlymeInstallation $env:FLYME_UPDATE_TARGET $env:FLYME_UPDATE_VERSION | ConvertTo-Json -Compress } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
`;
  try{
    const {stdout}=await promisify(execFile)(powershell(),command(script),{windowsHide:true,timeout:20000,env:{...process.env,FLYME_UPDATE_TARGET:directory,FLYME_UPDATE_VERSION:version}});
    return JSON.parse(stdout.replace(/^\uFEFF/,''));
  }catch(error){throw Error('仅支持已登记的 Windows 安装版原目录更新；请先安装本版，开发目录和便携目录不会被自动覆盖。',{cause:error});}
}
async function prepareInstall(plan,{signal,timeoutMs=120000,stopTimeoutMs=10000,workerSource=worker}={}){
  const job=path.dirname(plan.installer),planFile=path.join(job,'plan.json'),ready=path.join(job,'ready.json'),stopped=path.join(job,'stopped.json'),token=crypto.randomUUID();
  fs.writeFileSync(planFile,JSON.stringify({...plan,parentPid:process.pid,ready,token}),{flag:'wx'});
  // Start-Process keeps the installer independent of Electron's shutdown.
  // Its supervisor retains the actual Process handle, never a reusable PID.
  const source=workerSource();
  const child=spawn(powershell(),command(worker()+'\nWatch-FlymeUpdate $env:FLYME_UPDATE_PLAN'),{cwd:job,env:{...process.env,FLYME_UPDATE_PLAN:planFile,FLYME_UPDATE_PS:powershell(),FLYME_UPDATE_CODE:command(source+'\nInvoke-FlymeUpdate $env:FLYME_UPDATE_PLAN').at(-1)},detached:false,windowsHide:true,stdio:'ignore'});
  let failure,exited=false,spawnFailed=false;
  child.once('error',error=>{failure=error;spawnFailed=!child.pid;});
  child.once('exit',code=>{exited=true;if(code!==0)failure=Error(`更新监督进程已退出（${code}）`);});
  let cancelling;
  const cancel=()=>cancelling??=(async()=>{
    if(fs.existsSync(path.join(job,'commit.json')))throw Error('更新已提交，不能取消安装');
    fs.writeFileSync(path.join(job,'cancel.json'),JSON.stringify({token}),{flag:'wx'});
    const deadline=Date.now()+stopTimeoutMs;
    while(!spawnFailed){
      if(exited&&fs.existsSync(stopped)){
        const status=JSON.parse(fs.readFileSync(stopped,'utf8').replace(/^\uFEFF/,''));
        if(status.token===token&&status.helperStopped===true)return;
        throw Error('更新辅助进程退出回执无效');
      }
      if(Date.now()>deadline)throw Error('无法确认更新辅助进程已退出，已保留更新缓存');
      await pause(80);
    }
  })();
  try{
    const deadline=Date.now()+timeoutMs;
    while(!fs.existsSync(ready)){signal?.throwIfAborted();if(failure)throw failure;if(Date.now()>deadline)throw Error('更新安装进程准备超时，软件未退出');await pause(80);}
    const result=JSON.parse(fs.readFileSync(ready,'utf8').replace(/^\uFEFF/,''));
    if(result.ok!==true)throw Error(result.message||'更新安装进程未就绪');
    if(exited||fs.existsSync(stopped))throw Error('更新辅助进程在提交前已退出，软件未退出');
    signal?.throwIfAborted();child.unref();return {cancel};
  }catch(error){
    try{await cancel();}catch(cause){throw Object.assign(Error(error.message+'；'+cause.message,{cause}),{preserveUpdateJob:true});}
    throw error;
  }
}
class AppUpdate {
  constructor({version,directory,cacheDirectory,supported,onState=()=>{},quit,fetchImpl=(...args)=>fetch(...args),inspect=readInstalled,prepare=prepareInstall,pauseClients,resumeClients}){
    Object.assign(this,{version,directory,cacheDirectory,supported,onState,quit,fetchImpl,inspect,prepare,pauseClients,resumeClients});
    this.state={phase:'idle',percent:0,version:'',message:'',supported};this.task=null;this.controller=null;
    const result=path.join(cacheDirectory,'result.json');
    if(fs.existsSync(result)){
      try{
        const saved=JSON.parse(fs.readFileSync(result,'utf8').replace(/^\uFEFF/,''));
        if(!saved||!['error','updated'].includes(saved.phase)||typeof saved.message!=='string'||saved.message.length>2000)throw Error('更新结果结构无效');
        Object.assign(this.state,{phase:saved.phase,version:saved.version,message:saved.message});fs.unlinkSync(result);
      }catch(error){this.state.phase='error';this.state.message='无法读取上次更新结果，请保留更新缓存检查：'+error.message;}
    }
  }
  snapshot(){return {...this.state};}
  report(change){Object.assign(this.state,change);this.onState(this.snapshot());}
  close(){this.controller?.abort();}
  run(){
    if(this.task)return this.task;
    this.task=this.update().finally(()=>{this.task=null;this.controller=null;});return this.task;
  }
  async update(){
    let job,handle,prepared,downloadDeadline,completed=false,preserveJob=false,clientsPausing=false;
    this.controller=new AbortController();
    try{
      if(!this.supported)throw Error('请先使用 Windows 安装版；开发或便携目录不支持重启更新');
      this.report({phase:'checking',message:'正在检查最新版',percent:0});
      await this.inspect(this.directory,this.version);
      const options={signal:this.controller.signal,redirect:'error',credentials:'omit',cache:'no-store'};
      const response=await this.fetchImpl(FEED,{...options,signal:AbortSignal.any([options.signal,AbortSignal.timeout(15000)])});if(response.status!==200||!response.body)throw Error(`检查更新失败（HTTP ${response.status}）`);
      const chunks=[];let length=0;
      for await(const chunk of response.body){length+=chunk.length;if(length>16384)throw Error('服务器更新信息过大');chunks.push(Buffer.from(chunk));}
      let value;try{value=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('服务器未返回有效更新信息');}
      const latest=validateLatest(value,this.version);
      if(!latest.newer){this.report({phase:'current',message:'当前版本无需更新',version:latest.version});return this.snapshot();}
      fs.mkdirSync(this.cacheDirectory,{recursive:true});job=fs.mkdtempSync(path.join(this.cacheDirectory,'update-'));
      const partial=path.join(job,'installer.part'),installer=path.join(job,path.basename(latest.url));
      this.report({phase:'downloading',message:`正在下载 ${latest.version}`,version:latest.version});
      downloadDeadline=setTimeout(()=>this.controller.abort(),10*60*1000);
      const download=await this.fetchImpl(latest.downloadURL,{...options,headers:{'Accept-Encoding':'identity'}});
      if(download.status!==200||!download.body)throw Error(`下载安装包失败（HTTP ${download.status}）`);
      const contentLength=download.headers.get('content-length');if(contentLength!==null&&contentLength!==String(latest.size))throw Error('安装包长度与更新信息不符');
      handle=await fs.promises.open(partial,'wx');const hash=crypto.createHash('sha256');let received=0,lastProgress=0;
      for await(const chunk of download.body){
        received+=chunk.length;if(received>latest.size)throw Error('安装包超过声明大小');
        hash.update(chunk);await handle.writeFile(chunk);
        if(Date.now()-lastProgress>=250){lastProgress=Date.now();this.report({percent:Math.floor(received/latest.size*100)});}
      }
      clearTimeout(downloadDeadline);
      await handle.close();handle=null;
      if(received!==latest.size||hash.digest('hex')!==latest.sha256)throw Error('安装包校验失败，未退出或安装，请重试');
      const file=await fs.promises.open(partial,'r');try{const head=Buffer.alloc(2);await file.read(head,0,2,0);if(head.toString()!=='MZ')throw Error('下载文件不是 Windows 安装包');}finally{await file.close();}
      fs.renameSync(partial,installer);
      if(this.pauseClients){
        this.report({phase:'preparing',message:'正在等待 Signal 安全退出',percent:100});
        clientsPausing=true;
        await this.pauseClients();
        this.controller.signal.throwIfAborted();
      }
      this.report({phase:'preparing',message:'正在准备重启更新',percent:100});
      prepared=await this.prepare({directory:this.directory,oldVersion:this.version,version:latest.version,installer,sha256:latest.sha256,size:latest.size,result:path.join(this.cacheDirectory,'result.json')},{signal:this.controller.signal});
      this.controller.signal.throwIfAborted();
      this.report({phase:'installing',message:'正在退出并安装更新'});
      fs.writeFileSync(path.join(job,'commit.json'),JSON.stringify({version:latest.version,sha256:latest.sha256}),{flag:'wx'});
      completed=true;this.quit();return this.snapshot();
    }catch(error){
      preserveJob=error.preserveUpdateJob===true;
      const failures=[this.controller.signal.aborted&&!preserveJob?'更新已取消或超时，当前版本未被替换':error.message];
      if(prepared&&!completed)try{await prepared.cancel();}catch(cause){preserveJob=true;failures.push(cause.message);}
      if(clientsPausing&&!completed)try{await this.resumeClients?.();}catch(cause){failures.push(cause.message);}
      const message=failures.join('；');
      this.report({phase:'error',message});throw Error(message,{cause:error});
    }finally{
      clearTimeout(downloadDeadline);this.controller.abort();if(handle)await handle.close();
      if(job&&!completed&&!preserveJob){for(const name of fs.readdirSync(job)){const file=path.join(job,name);if(fs.lstatSync(file).isFile())fs.unlinkSync(file);}fs.rmdirSync(job);}
    }
  }
}
module.exports={FEED,versionParts,validateLatest,AppUpdate,readInstalled,prepareInstall,updateCacheDirectory,updateOwnsStartup};
