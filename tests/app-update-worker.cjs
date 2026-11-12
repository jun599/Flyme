'use strict';
// Real Windows process handoff + tiny NSIS installer; no real registration or accounts.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {spawn,spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),output=path.join(root,'output','app-update-worker');fs.mkdirSync(output,{recursive:true});
const run=fs.mkdtempSync(path.join(output,'run-')),checks=[];
const ps=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
const encoded=s=>['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(s,'utf16le').toString('base64')];
const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(test,label){const deadline=Date.now()+25000;while(Date.now()<deadline){if(await test())return;await delay(80);}throw Error(label);}
async function main(){
  assert.equal(process.platform,'win32');
  const stub=path.join(run,'fixture.exe'),code=String.raw`using System;using System.IO;using System.Threading;class Fixture{static void Main(string[] args){string d=AppDomain.CurrentDomain.BaseDirectory;if(args.Length==2&&args[0]=="wait"){File.WriteAllText(Path.Combine(d,"parent-ready.txt"),"ready");while(File.Exists(args[1]))Thread.Sleep(50);}else File.WriteAllText(Path.Combine(d,"restarted.txt"),File.ReadAllText(Path.Combine(d,"version.txt")));}}`;
  const built=spawnSync(ps,encoded('Add-Type -TypeDefinition $env:FLYME_FIXTURE_SOURCE -OutputAssembly $env:FLYME_FIXTURE_EXE -OutputType WindowsApplication'),{env:{...process.env,FLYME_FIXTURE_SOURCE:code,FLYME_FIXTURE_EXE:stub},windowsHide:true,encoding:'utf8',timeout:30000});if(built.error)throw built.error;assert.equal(built.status,0,built.stderr);
  const source=fs.readFileSync(path.join(root,'src','update-install.ps1'),'utf8');
  for(const mode of ['success','tampered-after-ready','installer-failure','wrong-parent','cancelled-before-commit']){
    const base=path.join(run,mode),target=path.join(base,'installed with spaces'),cache=path.join(base,'cache'),job=path.join(cache,'update-fixture');fs.mkdirSync(target,{recursive:true});fs.mkdirSync(job,{recursive:true});
    const exe=path.join(target,'Free-Rebuild.exe'),hold=path.join(base,'hold'),versionFile=path.join(target,'version.txt');fs.copyFileSync(stub,exe);fs.writeFileSync(hold,'hold');fs.writeFileSync(versionFile,'9.0.0');
    fs.mkdirSync(path.join(target,'data','browser'),{recursive:true});const data=path.join(target,'data','browser','login-marker');fs.writeFileSync(data,'public fixture login and settings');const before=sha(data);
    const parent=spawn(exe,['wait',hold],{windowsHide:true,stdio:'ignore'});let parentDone=false;parent.once('exit',()=>{parentDone=true;});
    try{
      await until(()=>fs.existsSync(path.join(target,'parent-ready.txt')),'fixture parent did not start');
      const installer=path.join(job,'Flyme-9.0.1-windows-x64-setup.exe'),nsi=path.join(base,'fixture.nsi');
      fs.writeFileSync(nsi,'\uFEFF'+`Unicode true\nRequestExecutionLevel user\nSilentInstall silent\nOutFile "${installer}"\nSection\n`+(mode==='installer-failure'?'SetErrorLevel 7\nQuit\n':'FileOpen $0 "$INSTDIR\\version.txt" w\nFileWrite $0 "9.0.1"\nFileClose $0\n')+'SectionEnd\n');
      const compiled=spawnSync(path.join(root,'output','tools','nsis-3.13','makensis.exe'),['/INPUTCHARSET','UTF8','/V2',nsi],{windowsHide:true,encoding:'utf8',timeout:30000});if(compiled.error)throw compiled.error;assert.equal(compiled.status,0,compiled.stderr);
      const planFile=path.join(job,'plan.json'),ready=path.join(job,'ready.json'),result=path.join(cache,'result.json'),errorFile=path.join(base,'error.txt');
      fs.writeFileSync(planFile,JSON.stringify({directory:target,oldVersion:'9.0.0',version:'9.0.1',installer,sha256:sha(installer),size:fs.statSync(installer).size,parentPid:mode==='wrong-parent'?process.pid:parent.pid,ready,result}));
      const script=source+String.raw`
function Read-FlymeInstallation($Target,$Version) {if([IO.File]::ReadAllText((Join-Path $Target 'version.txt')) -ne $Version){throw 'fixture version mismatch'};return @{version=$Version}}
function Show-FlymeUpdateError($Message) {[IO.File]::WriteAllText($env:FLYME_FIXTURE_ERROR,$Message)}
Invoke-FlymeUpdate $env:FLYME_UPDATE_PLAN
`;
      const child=spawn(ps,encoded(script),{cwd:base,env:{...process.env,FLYME_UPDATE_PLAN:planFile,FLYME_FIXTURE_ERROR:errorFile},windowsHide:true,stdio:['ignore','pipe','pipe']});let stderr='';child.stderr.on('data',b=>{stderr+=b;});const finished=new Promise(resolve=>child.once('exit',code=>resolve(code)));
      await until(()=>fs.existsSync(ready),'worker did not acknowledge readiness: '+stderr);
      if(mode==='wrong-parent'){assert.equal(JSON.parse(fs.readFileSync(ready,'utf8')).ok,false);assert.equal(await finished,1);assert.equal(parentDone,false);}
      else{
        assert.equal(JSON.parse(fs.readFileSync(ready,'utf8')).ok,true);assert.equal(fs.readFileSync(versionFile,'utf8'),'9.0.0');assert.equal(fs.existsSync(path.join(target,'restarted.txt')),false);
        if(mode==='tampered-after-ready')fs.appendFileSync(installer,'tamper');
        if(mode!=='cancelled-before-commit')fs.writeFileSync(path.join(job,'commit.json'),JSON.stringify({version:'9.0.1',sha256:JSON.parse(fs.readFileSync(planFile,'utf8')).sha256}));
        fs.unlinkSync(hold);
        if(mode==='cancelled-before-commit'){assert.equal(await finished,0,stderr);assert.equal(fs.existsSync(result),false);assert.equal(fs.readFileSync(versionFile,'utf8'),'9.0.0');assert.equal(fs.existsSync(path.join(target,'restarted.txt')),false);assert.equal(sha(data),before);checks.push(mode);console.log('PASS: '+mode);continue;}
        await until(()=>fs.existsSync(result),'worker did not finish: '+stderr);assert.equal(await finished,mode==='success'?0:1,stderr);
        const state=JSON.parse(fs.readFileSync(result,'utf8'));assert.equal(state.phase,mode==='success'?'updated':'error');
        if(mode==='success'){await until(()=>fs.existsSync(path.join(target,'restarted.txt')),'updated app was not relaunched');assert.equal(fs.readFileSync(path.join(target,'restarted.txt'),'utf8'),'9.0.1');assert.equal(fs.existsSync(job),false);}
        else{assert.equal(fs.readFileSync(versionFile,'utf8'),'9.0.0');assert.equal(fs.existsSync(path.join(target,'restarted.txt')),false);assert.ok(fs.existsSync(errorFile));}
      }
      assert.equal(sha(data),before);checks.push(mode);console.log('PASS: '+mode);
    }finally{if(fs.existsSync(hold))fs.unlinkSync(hold);await until(()=>parentDone,'fixture parent did not exit');}
  }
  fs.writeFileSync(path.join(run,'results.json'),JSON.stringify({passed:true,checks,scope:'Actual Windows parent wait, hash recheck, silent NSIS invocation with spaces and fresh process restart; registration reader and error dialog replaced by explicit fixture functions; real account/installation registration untouched'},null,2));console.log('Results: '+path.join(run,'results.json'));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
