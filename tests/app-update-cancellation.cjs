'use strict';
// Actual Windows supervisor/helper processes; no registry, NSIS or application
// install. The helper only holds an isolated file and writes public markers.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {prepareInstall}=require('../src/app-update.cjs');
const root=path.resolve(__dirname,'..'),output=path.join(root,'output','update-cancel-20261114');fs.mkdirSync(output,{recursive:true});
const run=fs.mkdtempSync(path.join(output,'run-')),checks=[];
const source=fs.readFileSync(path.join(root,'src/update-install.ps1'),'utf8');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(test,label){const end=Date.now()+60000;while(Date.now()<end){if(test())return;await delay(50);}throw Error(label);}
const helper=mode=>source+String.raw`
function Invoke-FlymeUpdate($PlanFile) {
  $plan=[IO.File]::ReadAllText($PlanFile)|ConvertFrom-Json
  $job=[IO.Path]::GetDirectoryName($PlanFile)
  $stream=[IO.File]::Open((Join-Path $job 'held-file'),[IO.FileMode]::Create,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
  try {
    Write-FlymeUpdateJson (Join-Path $job 'helper-started.json') @{pid=$PID;startTicks=([Diagnostics.Process]::GetCurrentProcess().StartTime.ToUniversalTime().Ticks.ToString())}
    if('${mode}' -eq 'timeout' -or '${mode}' -eq 'abort'){Start-Sleep -Seconds 120}
    if('${mode}' -eq 'slow-committed'){Start-Sleep -Seconds 21}
    if('${mode}' -eq 'rejected'){Write-FlymeUpdateJson $plan.ready @{ok=$false;message='public rejected preparation'};return}
    Write-FlymeUpdateJson $plan.ready @{ok=$true}
    while(-not (Test-Path -LiteralPath (Join-Path $job 'commit.json'))){Start-Sleep -Milliseconds 50}
    Start-Sleep -Milliseconds 500
    Write-FlymeUpdateJson (Join-Path $job 'public-completed.json') @{completed=$true}
  } finally {$stream.Dispose()}
}
`;
async function main(){
  assert.equal(process.platform,'win32');
  const unrelated=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{windowsHide:true,stdio:'ignore'});let unrelatedExited=false;unrelated.once('exit',()=>{unrelatedExited=true;});
  try{
    for(const mode of ['timeout','abort','ready-cancel','rejected','committed','slow-committed']){
      const job=path.join(run,mode);fs.mkdirSync(job);
      const installer=path.join(job,'Flyme-9.0.1-windows-x64-setup.exe');fs.writeFileSync(installer,'MZ public non-executable fixture');
      const controller=new AbortController();
      const plan={directory:path.join(job,'unused-target'),installer,oldVersion:'9.0.0',version:'9.0.1',sha256:'a'.repeat(64),size:31,result:path.join(run,'unused-result.json')};
      const started=path.join(job,'helper-started.json');
      const task=prepareInstall(plan,{signal:controller.signal,...(mode==='timeout'?{timeoutMs:60000}:{}),workerSource:()=>helper(mode)});
      const observed=task.then(value=>({value}),error=>({error}));
      await until(()=>fs.existsSync(started),'helper did not start: '+mode);
      const identity=JSON.parse(fs.readFileSync(started,'utf8'));
      if(mode==='abort')controller.abort(Error('public cancellation'));
      const result=await observed;
      if(mode==='timeout'||mode==='abort'||mode==='rejected'){
        assert.ok(result.error);assert.match(result.error.message,mode==='timeout'?/准备超时/:mode==='abort'?/public cancellation/:/public rejected preparation/);assert.notEqual(result.error.preserveUpdateJob,true);
      }else{
        assert.ok(result.value);
        if(mode.endsWith('committed')){
          fs.writeFileSync(path.join(job,'commit.json'),'{}');await assert.rejects(result.value.cancel(),/已提交/);
          await until(()=>fs.existsSync(path.join(job,'public-completed.json')),'committed helper was interrupted');
        }else await result.value.cancel();
      }
      if(!mode.endsWith('committed')){
        const stopped=JSON.parse(fs.readFileSync(path.join(job,'stopped.json'),'utf8'));assert.equal(stopped.helperStopped,true);assert.equal(stopped.token,JSON.parse(fs.readFileSync(path.join(job,'plan.json'),'utf8')).token);
        assert.equal(fs.existsSync(path.join(job,'public-completed.json')),false);
      }
      await until(()=>{try{process.kill(identity.pid,0);return false;}catch(error){if(error.code==='ESRCH')return true;throw error;}},'helper still alive: '+mode);
      // Windows refuses this rename while the actual helper holds FileShare.None.
      fs.renameSync(path.join(job,'held-file'),path.join(job,'released-file'));
      assert.equal(unrelatedExited,false);checks.push({mode,helperPid:identity.pid,helperExited:true,exclusiveFileReleased:true,unrelatedProcessUnaffected:true});console.log('PASS: '+mode);
    }
  }finally{unrelated.kill();await until(()=>unrelatedExited,'unrelated fixture process did not stop');}
  fs.writeFileSync(path.join(run,'results.json'),JSON.stringify({passed:true,checks,scope:'Production Node prepareInstall + production PowerShell supervisor + local mock helper only. No Electron, registry, installer invocation or real application directory.'},null,2)+'\n');
  console.log('Results: '+path.join(run,'results.json'));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
