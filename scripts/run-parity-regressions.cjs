'use strict';
// Sequential final UI regression runner. Each existing test owns an isolated
// output profile; no real profile, original app or package task is launched.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),os=require('node:os'),{spawn,spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),directory=path.join(root,'output/acceptance');fs.mkdirSync(directory,{recursive:true});
const npmCli=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');if(!fs.existsSync(npmCli))throw Error('current Node npm CLI unavailable');
function snapshot(){const result={};function walk(directory){for(const entry of fs.readdirSync(directory,{withFileTypes:true})){const full=path.join(directory,entry.name);if(entry.isDirectory())walk(full);else if(entry.isFile())result[path.relative(root,full).replaceAll('\\','/')]=crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');}}walk(path.join(root,'src'));return result;}
function changed(before,after){return [...new Set([...Object.keys(before),...Object.keys(after)])].filter(file=>before[file]!==after[file]);}
function finalJson(log){for(let index=log.lastIndexOf('\n{');index>=0;index=log.lastIndexOf('\n{',index-1)){try{return JSON.parse(log.slice(index+1).trim());}catch{}}throw Error('final JSON missing');}
const all=process.argv.includes('--all');
const allowedMainIds=(process.env.FREE_SERIAL_BASELINE_PIDS||'').split(',').filter(Boolean).map(value=>{if(!/^\d+$/.test(value))throw Error('invalid-baseline-pid');return Number(value);}).sort((a,b)=>a-b);
const sameMains=resources=>JSON.stringify(resources.projectMainIds)===JSON.stringify(allowedMainIds);
function resourceStatus(){
  const script="$ErrorActionPreference='Stop';$s=Get-CimInstance Win32_OperatingSystem;$prefix=$env:FREE_SERIAL_PROJECT_ROOT+[IO.Path]::DirectorySeparatorChar;$p=@(Get-CimInstance Win32_Process -Filter \"Name = 'electron.exe'\"|Where-Object{$_.ExecutablePath -and $_.ExecutablePath.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -and $_.CommandLine -notlike '*--type=*'});[ordered]@{freePhysicalMiB=[math]::Round($s.FreePhysicalMemory/1024);freeVirtualMiB=[math]::Round($s.FreeVirtualMemory/1024);projectMainCount=$p.Count;projectMainIds=@($p|ForEach-Object{$_.ProcessId}|Sort-Object);includesIsolatedRuntimePaths=$true}|ConvertTo-Json -Compress";
  const result=spawnSync(path.join(process.env.SystemRoot||'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-Command',script],{cwd:root,env:{...process.env,FREE_SERIAL_PROJECT_ROOT:root},windowsHide:true,encoding:'utf8',maxBuffer:262144,timeout:20000});
  if(result.status!==0)throw Error('resource-preflight-unavailable: '+(result.error?.code||result.status));
  return JSON.parse(result.stdout.trim().replace(/^\uFEFF/,''));
}
async function runAll(){
  const resumeDirectory=process.env.FREE_SERIAL_RESUME?path.resolve(process.env.FREE_SERIAL_RESUME):null;
  if(resumeDirectory&&(path.dirname(resumeDirectory)!==directory||!path.basename(resumeDirectory).startsWith('serial-')))throw Error('resume-directory-outside-verification-output');
  const output=resumeDirectory||fs.mkdtempSync(path.join(directory,'serial-20261027-')),file=path.join(output,'results.json');
  const result=resumeDirectory?JSON.parse(fs.readFileSync(file,'utf8')):{startedAt:new Date().toISOString(),originalExecuted:false,realDataTouched:false,packaged:false,windowsStartupItemsWritten:false,serial:true,baselineProjectMainIds:allowedMainIds,sourceBefore:snapshot(),runners:{},passed:false};
  if(resumeDirectory&&changed(result.sourceBefore,snapshot()).length)throw Error('cannot-resume-after-source-change');
  if(resumeDirectory){result.resumedAt=new Date().toISOString();delete result.error;delete result.environmentBlocked;}
  let tasks=[['unit',['test'],'unit'],['startup',['run','test:startup']],['desktop',['run','test:desktop']],['interaction',['run','test:interaction']],['tabs',['run','test:tabs']],['workspace-ui',['run','test:workspace-ui']],['context-view',['run','test:context-view']],['unread',['run','test:unread']],['local',['run','test:local']],['fixes',['run','test:fixes']],['chat',['run','test:chat']],['locales',['run','test:locales']],['proxy',['run','test:proxy']],['window',['run','test:window']],['network',['run','test:network']],['lifecycle',['run','test:lifecycle']],['queue',['run','test:queue']],['ui-speed',['run','test:ui-speed']]];
  if(process.argv.includes('--continued-local')){
    result.scope='latest local implementation: full existing regression and new production IPC workflows';
    tasks.push(...[['activity','test:activity'],['staged','test:staged'],['jobs','test:jobs'],['environments','test:environments'],['voice','test:voice']].map(([name,script])=>[name,['run',script]]));
  }
  if(process.argv.includes('--notification-feedback')){
    result.scope='notification asynchronous failure feedback: full unit, desktop settings, both WA native arrival paths; original and OS policy untouched';
    tasks=tasks.filter(([name])=>['unit','desktop'].includes(name));
    tasks.push(['activity',['run','test:activity']]);
  }
  if(process.argv.includes('--ui-clarity')){
    result.scope='UI typography and contrast: full unit, desktop, workspace scaling and all-platform stable unread tabs';
    tasks=tasks.filter(([name])=>['unit','desktop','workspace-ui','tabs'].includes(name));
  }
  if(process.argv.includes('--speed-stability')){
    result.scope='cross-platform background readiness, latest page intent and visible bounded activity degradation; no real accounts or original runtime';
    tasks=[['unit',['test'],'unit'],...[
      ['page-intent','test:page-intent'],['background-platforms','test:background-platforms'],['activity-capacity','test:activity-capacity'],
      ['desktop','test:desktop'],['interaction','test:interaction'],['context-view','test:context-view'],['lifecycle','test:lifecycle'],
      ['activity','test:activity'],['chat','test:chat'],['queue','test:queue'],['staged','test:staged'],['jobs','test:jobs']
    ].map(([name,script])=>[name,['run',script]])];
  }
  if(process.argv.includes('--installer-preflight')){
    result.scope='latest installer candidate: late creation error ownership, background timeout, native window lifecycle and authenticated session proxy; prior unaffected checks retain their historical source scope';
    tasks=[['unit',['test'],'unit'],...[
      ['late-activation','test:late-activation'],['page-intent','test:page-intent'],['background-platforms','test:background-platforms'],
      ['desktop','test:desktop'],['context-view','test:context-view'],['lifecycle','test:lifecycle'],['proxy','test:proxy'],['jobs','test:jobs']
    ].map(([name,script])=>[name,['run',script]])];
  }
  if(process.argv.includes('--continued-tgk-locales')){
    result.scope='0.1.3 TGK normalized text jobs, preparation/commit cancellation, startup guest button locales and bounded Windows atomic file replacement; isolated production IPC paths, no original or real messages';
    tasks=[['unit',['test'],'unit'],...[
      ['jobs-tgk','test:jobs-tgk'],['guest-locales','test:guest-locales'],['guest-locale-startup','test:guest-locale-startup'],
      ['jobs','test:jobs'],['chat','test:chat'],['locales','test:locales'],['desktop','test:desktop'],['environments','test:environments']
    ].map(([name,script])=>[name,['run',script]])];
  }
  if(process.argv.includes('--continued-tg-localization')){
    result.scope='S02 0.1.4 Telegram localization freeze: full unit, authored native-language fixture with real partition storage, desktop, chat, TGK text jobs and startup guest locales; isolated profiles only, anonymous external live checks excluded';
    tasks=[['unit',['test'],'unit'],...[
      ['tg-localization','test:tg-localization'],['desktop','test:desktop'],['chat','test:chat'],
      ['jobs-tgk','test:jobs-tgk'],['guest-locale-startup','test:guest-locale-startup']
    ].map(([name,script])=>[name,['run',script]])];
  }
  if(process.argv.includes('--continued-repair')){
    result.scope='affected regressions after staged-error and message-job wakeup corrections; new local workflows';
    const affected=tasks.filter(([name])=>['desktop','chat','queue'].includes(name));
    tasks=tasks.filter(([name])=>name==='unit');
    tasks.push(...[['staged','test:staged'],['jobs','test:jobs'],['environments','test:environments'],['voice','test:voice'],['adapters','test:adapters']].map(([name,script])=>[name,['run',script]]),...affected);
    const prior=path.join(directory,'serial-20261027-sTfbEw/results.json');
    const previous=JSON.parse(fs.readFileSync(prior,'utf8'));result.priorRegression=prior;result.changedSincePrior=changed(previous.sourceBefore,result.sourceBefore);
    if(result.changedSincePrior.some(file=>!['src/chat-preload.cjs','src/message-jobs.cjs'].includes(file)))throw Error('repair-has-unexpected-source-changes');
  }
  if(process.argv.includes('--after-floating-removal')){
    const previousFile=path.join(directory,'serial-20261027-8Ho2Yb/results.json'),previous=JSON.parse(fs.readFileSync(previousFile,'utf8'));
    const differences=changed(previous.sourceAfter,snapshot());
    if(!previous.passed||differences.length!==1||differences[0]!=='src/chat-preload.cjs')throw Error('floating-removal-recheck-has-unexpected-source-changes');
    result.scope='affected unit, desktop and chat after user-cancelled standalone scene bar';result.priorFullVerification=previousFile;result.changedSincePrior=differences;
    tasks=tasks.filter(([name])=>['unit','desktop','chat'].includes(name));
  }
  try{
    for(const [name,args,kind]of tasks){
      if(resumeDirectory&&result.runners[name]?.passed){console.log(JSON.stringify({reused:name,sourceUnchanged:true,checks:result.runners[name].checks}));continue;}
      if(result.runners[name]){
        const previous=result.runners[name],preserved=path.join(output,name+'.attempt-'+Date.now()+'.log');
        if(fs.existsSync(previous.log))fs.copyFileSync(previous.log,preserved);
        result.preservedFailures=[...(result.preservedFailures||[]),{...previous,log:preserved}];
      }
      const before=resourceStatus();
      if(!sameMains(before)||before.freePhysicalMiB<4096||before.freeVirtualMiB<4096){result.environmentBlocked={phase:name,...before};throw Error('resource-preflight-blocked');}
      const sourceBefore=snapshot(),logFile=path.join(output,name+'.log'),fd=fs.openSync(logFile,'w');console.log(JSON.stringify({started:name,resources:before}));
      let exitCode;try{exitCode=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,[npmCli,...args],{cwd:root,env:{...process.env},windowsHide:true,stdio:['ignore',fd,fd]});child.once('error',reject);child.once('close',resolve);});}finally{fs.closeSync(fd);}
      const log=fs.readFileSync(logFile,'utf8');let parsed,saved,parseError;
      if(kind==='unit'){
        const count=label=>Number(log.match(new RegExp('^[#ℹ] '+label+' (\\d+)','m'))?.[1]??NaN);
        parsed={passed:count('tests')>0&&count('pass')===count('tests')&&count('fail')===0&&count('skipped')===0,tests:count('tests'),checks:[],skipped:count('skipped')};
      }else try{parsed=finalJson(log);}catch(error){parseError=error.message;}
      saved=parsed;
      if(parsed?.output)for(const entry of ['results.json','desktop-results.json']){const candidate=path.join(parsed.output,entry);if(fs.existsSync(candidate)){saved=JSON.parse(fs.readFileSync(candidate,'utf8').replace(/^\uFEFF/,''));break;}}
      const sourceAfter=snapshot(),resourcesAfter=resourceStatus(),differences=changed(sourceBefore,sourceAfter);
      const item={passed:exitCode===0&&saved?.passed===true&&!differences.length&&sameMains(resourcesAfter),checks:kind==='unit'?parsed.tests:saved?.checks?.length||0,exitCode,applicationExitCode:saved?.applicationExitCode??saved?.exitCode??null,output:parsed?.output||null,log:logFile,sourceBefore,sourceAfter,sourceChangedDuringRun:differences,resourcesBefore:before,resourcesAfter,parseError,error:saved?.error||null};
      result.runners[name]=item;fs.writeFileSync(file,JSON.stringify(result,null,2));console.log(JSON.stringify({finished:name,passed:item.passed,checks:item.checks,exitCode,remainingProjectMains:resourcesAfter.projectMainCount}));
      if(!item.passed)throw Error('verification-failed: '+name);
    }
    result.sourceAfter=snapshot();result.sourceChangedAcrossBatch=changed(result.sourceBefore,result.sourceAfter);result.passed=!result.sourceChangedAcrossBatch.length;
  }catch(error){result.error=error.message;process.exitCode=1;}
  finally{result.completedAt=new Date().toISOString();fs.writeFileSync(file,JSON.stringify(result,null,2));console.log(JSON.stringify({passed:result.passed,output,result:file}));}
}
const reportFile=path.join(directory,'parity-ui-regressions-final.json');
const resume=process.argv.includes('--resume-interaction');
const report=resume?JSON.parse(fs.readFileSync(reportFile,'utf8')):{startedAt:new Date().toISOString(),originalExecuted:false,realDataTouched:false,packaged:false,sourceBefore:snapshot(),runners:{}};
if(resume){
  if(!report.runners.desktop?.passed||changed(report.sourceBefore,snapshot()).length)throw Error('cannot reuse desktop result after a source change');
  const previous=report.runners.interaction;
  if(previous&&!previous.passed){const preserved=path.join(directory,'parity-interaction-'+path.basename(previous.output)+'-failure.log');fs.copyFileSync(path.join(root,previous.log),preserved);report.preservedFailures=[...(report.preservedFailures||[]),{...previous,log:path.relative(root,preserved).replaceAll('\\','/'),correction:'wait for visible tab and assert its bounding box before measuring popup; same coordinate and state assertions retained'}];}
}
if(all)runAll().catch(error=>{console.error(error.message);process.exitCode=1;});
else (async()=>{
  for(const [name,script]of [['desktop','test:desktop'],['interaction','test:interaction'],['local','test:local'],['fixes','test:fixes']]){
    if(resume&&name==='desktop')continue;
    const sourceBefore=snapshot(),logFile=path.join(directory,'parity-'+name+'-final.log'),fd=fs.openSync(logFile,'w');console.log(name+' started');
    const exitCode=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,[npmCli,'run',script],{cwd:root,env:{...process.env},stdio:['ignore',fd,fd]});child.on('error',reject);child.on('close',resolve);});fs.closeSync(fd);
    const sourceAfter=snapshot();let result,parseError;try{result=finalJson(fs.readFileSync(logFile,'utf8'));}catch(error){parseError=error.message;}
    let output=result?.output;
    if(!output&&result?.profile)output=path.dirname(result.profile);
    let saved=result;
    if(output){for(const filename of name==='desktop'?['desktop-results.json','results.json']:['results.json']){const file=path.join(output,filename);if(fs.existsSync(file)){saved=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));break;}}}
    const summary={script,passed:exitCode===0&&saved?.passed===true,checks:saved?.checks?.length||0,exitCode,applicationExitCode:saved?.applicationExitCode??saved?.exitCode??null,overall:saved?.overall??null,output,log:path.relative(root,logFile).replaceAll('\\','/'),parseError,sourceBefore,sourceAfter,sourceChangedDuringRun:changed(sourceBefore,sourceAfter),failures:saved?.failed||[],error:saved?.error||null};
    if(summary.sourceChangedDuringRun.length)summary.passed=false;
    report.runners[name]=summary;report.sourceAfter=snapshot();report.sourceChangedAcrossBatch=changed(report.sourceBefore,report.sourceAfter);fs.writeFileSync(reportFile,JSON.stringify(report,null,2));
    console.log(JSON.stringify({name,passed:summary.passed,checks:summary.checks,exitCode,applicationExitCode:summary.applicationExitCode,output,sourceChanged:summary.sourceChangedDuringRun}));
    if(!summary.passed){process.exitCode=1;break;}
  }
  report.completedAt=new Date().toISOString();report.passed=Object.keys(report.runners).length===4&&Object.values(report.runners).every(item=>item.passed)&&!report.sourceChangedAcrossBatch?.length;fs.writeFileSync(reportFile,JSON.stringify(report,null,2));
  if(!report.passed)process.exitCode=1;
})().catch(error=>{report.error=error.stack;fs.writeFileSync(reportFile,JSON.stringify(report,null,2));console.error(error.stack);process.exitCode=1;});
