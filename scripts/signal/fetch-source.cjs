'use strict';
// Official pinned Git tree + per-blob integrity; resumable without large archives.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const work=path.resolve(__dirname,'../../output/signal-work-20261116'),source=path.join(work,'upstream'),commit='cb584b71326470abb8865bee5dd8c1b4631cbf9c';
const api='https://api.github.com/repos/signalapp/Signal-Desktop/git/';
const headers={'User-Agent':'Flyme-Signal-source-build','Accept':'application/vnd.github+json'};
const gitHash=bytes=>crypto.createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
async function download(url){
  let error;
  for(let attempt=0;attempt<3;attempt++){
    try{
      const response=await fetch(url,{headers,signal:AbortSignal.timeout(120000)});
      if(!response.ok){const failure=Error('HTTP '+response.status+' '+new URL(url).hostname);failure.retry=response.status===408||response.status===429||response.status>=500;throw failure;}
      return Buffer.from(await response.arrayBuffer());
    }catch(failure){error=failure;if(failure.retry===false)throw failure;if(attempt<2)await new Promise(resolve=>setTimeout(resolve,1000*(attempt+1)));}
  }
  throw error;
}
function destination(relative){
  if(relative.includes('\\')||relative.split('/').some(part=>part==='..'||part==='.'||!part))throw Error('Unsafe source path');
  const file=path.resolve(source,relative),inside=path.relative(source,file);
  if(inside.startsWith('..')||path.isAbsolute(inside))throw Error('Source path escapes root');
  return file;
}
(async()=>{
  fs.mkdirSync(source,{recursive:true});
  const treeFile=path.join(work,'official-source-tree.json');let metadata;
  if(fs.existsSync(treeFile))metadata=JSON.parse(fs.readFileSync(treeFile,'utf8'));
  else{
    const pinned=JSON.parse((await download(api+'commits/'+commit)).toString());
    if(pinned.sha!==commit)throw Error('Unexpected upstream commit');
    const tree=JSON.parse((await download(api+'trees/'+pinned.tree.sha+'?recursive=1')).toString());
    if(tree.truncated||tree.sha!==pinned.tree.sha)throw Error('Incomplete upstream tree');
    metadata={commit,tree:tree.sha,entries:tree.tree};fs.writeFileSync(treeFile,JSON.stringify(metadata,null,2));
  }
  if(metadata.commit!==commit || metadata.tree!=='6f46edae3521c5e6b6261705cb68a5828245f0ca')throw Error('Cached tree commit or tree mismatch');
  const skipLargeFixtures=process.argv.includes('--build-files');
  const skipped=[],files=[];const names=new Set();
  for(const entry of metadata.entries){
    if(entry.type==='tree')continue;
    if(entry.type!=='blob'||!['100644','100755','120000'].includes(entry.mode))throw Error('Unsupported Git entry '+entry.path);
    if(entry.mode==='120000')throw Error('Upstream symlink needs explicit handling: '+entry.path);
    const target=destination(entry.path),name=target.toLowerCase();if(names.has(name))throw Error('Case-colliding Git path '+entry.path);names.add(name);
    if(skipLargeFixtures&&entry.path.startsWith('fixtures/')&&entry.size>1024*1024){skipped.push({path:entry.path,size:entry.size,sha:entry.sha,reason:'large-test-fixture-deferred'});continue;}
    files.push({...entry,target});
  }
  files.sort((a,b)=>a.size-b.size);
  const report={commit,tree:metadata.tree,mode:skipLargeFixtures?'build-files':'all-files',total:files.length,downloaded:0,verifiedExisting:0,bytes:0,skipped,failed:[],startedAt:new Date().toISOString()};
  console.log(JSON.stringify({phase:'fetch',files:files.length,skipped:skipped.length,bytes:files.reduce((sum,f)=>sum+f.size,0)}));
  let next=0,lastPrint=Date.now();
  async function worker(){
    while(next<files.length){
      const entry=files[next++];
      try{
        if(fs.existsSync(entry.target)){
          if(gitHash(fs.readFileSync(entry.target))!==entry.sha)throw Error('Existing source differs; not overwritten');
          report.verifiedExisting++;
        }else{
          const url='https://raw.githubusercontent.com/signalapp/Signal-Desktop/'+commit+'/'+entry.path.split('/').map(encodeURIComponent).join('/');
          const bytes=await download(url);
          if(bytes.length!==entry.size||gitHash(bytes)!==entry.sha)throw Error('Git blob integrity mismatch');
          fs.mkdirSync(path.dirname(entry.target),{recursive:true});const temporary=entry.target+'.download-'+process.pid;
          fs.writeFileSync(temporary,bytes,{flag:'wx'});fs.renameSync(temporary,entry.target);report.downloaded++;report.bytes+=bytes.length;
        }
      }catch(error){const detail=error.message+(error.cause?.code?' ('+error.cause.code+')':'');report.failed.push({path:entry.path,error:detail});console.error(JSON.stringify({failed:entry.path,error:detail}));}
      if(Date.now()-lastPrint>15000){lastPrint=Date.now();console.log(JSON.stringify({done:report.downloaded+report.verifiedExisting,total:files.length,failed:report.failed.length,bytes:report.bytes}));}
    }
  }
  await Promise.all(Array.from({length:3},()=>worker()));report.completedAt=new Date().toISOString();
  fs.writeFileSync(path.join(work,'source-fetch-'+report.mode+'.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
  if(report.failed.length)process.exitCode=1;
})().catch(error=>{console.error(error.stack);process.exitCode=1;});

