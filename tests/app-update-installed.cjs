'use strict';
// Called only inside the installer's existing guarded, owned Windows fixture.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function upgradeThroughUpdater({target,profile,run,installer,oldVersion,version,installerEnv}){
  assert(path.dirname(target)===run&&path.basename(run).startsWith('Free-Rebuild-installer-test-'));
  const fileHash=crypto.createHash('sha256').update(fs.readFileSync(installer)).digest('hex'),size=fs.statSync(installer).size;
  const status=path.join(run,'auto-update-process.json'),failure=path.join(run,'auto-update-error.txt'),events=path.join(run,'auto-update-phases.jsonl'),requests=[];
  const server=http.createServer((req,res)=>{
    requests.push({url:req.url,cookie:req.headers.cookie,authorization:req.headers.authorization});
    if(req.url==='/latest'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({version,platform:'win32',arch:'x64',packageType:'installer',url:`downloads/Flyme-${version}-windows-x64-setup.exe`,size,sha256:fileHash}));}
    else if(req.url==='/installer'){res.setHeader('Content-Length',size);fs.createReadStream(installer).pipe(res);}
    else{res.writeHead(404);res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let app,appProcess,restartedPid=null;
  async function until(check,label){const deadline=Date.now()+90000;while(Date.now()<deadline){if(fs.existsSync(failure))throw Error(fs.readFileSync(failure,'utf8'));if(await check())return;await wait(150);}throw Error(label);}
  function closeOwned(pid){
    const script=String.raw`$ErrorActionPreference='Stop'; $p=Get-Process -Id ([int]$env:FLYME_TEST_PID); if(-not [string]::Equals($p.Path,$env:FLYME_TEST_EXE,[StringComparison]::OrdinalIgnoreCase)){throw 'test process ownership mismatch'}; $deadline=[DateTime]::UtcNow.AddSeconds(10); while($p.MainWindowHandle -eq [IntPtr]::Zero -and [DateTime]::UtcNow -lt $deadline){Start-Sleep -Milliseconds 100;$p.Refresh()}; if($p.MainWindowHandle -eq [IntPtr]::Zero){throw 'restarted test application has no visible window'}; if(-not $p.CloseMainWindow()){throw 'test window did not accept close'}; if(-not $p.WaitForExit(20000)){throw 'test app failed normal exit'}; 'closed'`;
    const result=spawnSync(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,encoding:'utf8',timeout:30000,env:{...process.env,FLYME_TEST_PID:String(pid),FLYME_TEST_EXE:path.join(target,'Free-Rebuild.exe')}});if(result.error)throw result.error;assert.equal(result.status,0,result.stderr);
  }
  try{
    let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
    const env={...process.env,...installerEnv,FREE_REBUILD_DATA_DIR:profile,FREE_REBUILD_TEST_STATUS:status};for(const key of ['NODE_PATH','NODE_OPTIONS','ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];
    app=await pw._electron.launch({executablePath:path.join(target,'Free-Rebuild.exe'),cwd:run,env,timeout:30000});appProcess=app.process();const page=await app.firstWindow();await page.getByTestId('platform-custom').waitFor({timeout:15000});
    await page.evaluate(()=>window.free.invoke('saveSettings',{clientCloseType:2}));const parentPid=appProcess.pid,oldState=JSON.parse(fs.readFileSync(path.join(profile,'state.json'),'utf8'));
    await until(()=>fs.existsSync(status),'old fixture app did not report readiness');fs.unlinkSync(status);
    await app.evaluate(({app},input)=>{
      const require=process.getBuiltinModule('module').createRequire(input.module);
      const fs=require('node:fs'),{AppUpdate,FEED}=require(input.module);
      const updater=new AppUpdate({version:app.getVersion(),directory:input.target,cacheDirectory:input.cache,supported:true,
        fetchImpl:(url,options)=>fetch(input.endpoint+(url===FEED?'/latest':'/installer'),options),
        onState:state=>fs.appendFileSync(input.events,JSON.stringify(state)+'\n'),quit:()=>app.quit()});
      updater.run().catch(error=>fs.writeFileSync(input.failure,error.stack));
    },{module:path.join(root,'src','app-update.cjs'),target,cache:path.join(run,'auto-update-cache'),endpoint:`http://127.0.0.1:${server.address().port}`,events,failure});
    await until(()=>fs.existsSync(status)&&JSON.parse(fs.readFileSync(status,'utf8')).pid!==parentPid,'new installed app did not restart');
    restartedPid=JSON.parse(fs.readFileSync(status,'utf8')).pid;
    await until(()=>appProcess.exitCode!==null,'old app did not finish shutdown');assert.equal(appProcess.exitCode,0);
    const result=JSON.parse(fs.readFileSync(path.join(run,'auto-update-cache','result.json'),'utf8'));assert.equal(result.phase,'updated');assert.equal(result.version,version);
    const nextState=JSON.parse(fs.readFileSync(path.join(profile,'state.json'),'utf8'));assert.deepEqual(nextState.accounts,oldState.accounts);assert.deepEqual(nextState.settings,oldState.settings);
    closeOwned(restartedPid);restartedPid=null;app=null;
    assert(requests.every(request=>!request.cookie&&!request.authorization));assert.equal(requests.filter(request=>request.url==='/installer').length,1);
    const phases=[...new Set(fs.readFileSync(events,'utf8').trim().split('\n').map(line=>JSON.parse(line).phase))];assert.deepEqual(phases,['checking','downloading','preparing','installing']);
    return {passed:true,oldVersion,version,sha256:fileHash,size,phases,profileAccountsAndSettingsPreserved:true,server:'loopback fixture translating fixed feed URLs',scope:'Actual old installed app runs production updater; real registration/hash checks, complete EXE download, original NSIS upgrade, normal old-process exit and new installed app restart. The old UI predates the button; button/IPC verified separately.'};
  }finally{
    try{if(restartedPid)closeOwned(restartedPid);if(app&&appProcess.exitCode===null)await app.close();}finally{await new Promise(resolve=>server.close(resolve));}
  }
}
module.exports={upgradeThroughUpdater};
