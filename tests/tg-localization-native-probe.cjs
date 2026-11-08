'use strict';
// Explicit live anonymous probe, not a default regression test. No original
// Free code, production main/preload, real data, login input, screenshots,
// request/response bodies, QR values or authentication tokens are inspected.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),base=path.join(root,'output','tg-localization-native-probe');
const target='https://web.telegram.org/k/',protectedPid=8624;
const publicKeys=['Login.QR.Title','Login.QR.Help2','Login.Title','Login.PhoneLabel','Login.Next'];
const methods=['getLangPackAndApply','getLastRequestedLangCode','getLastRequestedNormalizedLangCode','getLastAppliedLangCode'];
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function bounded(promise,label,timeoutMs){let timer;return Promise.race([promise,new Promise((_resolve,reject)=>{timer=setTimeout(()=>{const error=Error(label+' timed out');error.code='PROBE_TIMEOUT';reject(error);},timeoutMs);})]).finally(()=>clearTimeout(timer));}
function safeError(error){
  const clean=value=>String(value??'').replace(/(?:https?|wss?):\/\/[^\s"'<>]+/g,value=>{try{return new URL(value).origin;}catch{return '[url]';}}).slice(0,450);
  return {name:clean(error?.name||'Error'),code:clean(error?.code||error?.type||''),message:clean(error?.message||error)};
}
function insideOutput(profile){return path.dirname(profile).startsWith(base+path.sep)&&path.basename(profile)==='profile';}

async function electronEntry(){
  const {app,BrowserWindow,session}=require('electron');
  const profile=path.resolve(process.env.FREE_TG_NATIVE_PROBE_PROFILE||'');
  const partition=process.env.FREE_TG_NATIVE_PROBE_PARTITION;
  assert.ok(insideOutput(profile),'Probe profile must be a new directory inside its output run');
  assert.equal(path.resolve(app.getAppPath()),path.join(path.dirname(profile),'runtime','resources','app'),'Only the dedicated probe entry may launch');
  assert.equal(process.env.FREE_REBUILD_DATA_DIR,path.join(profile,'production-guard'));
  assert.match(partition||'',/^persist:tg-native-probe-[a-zA-Z0-9-]+$/);
  assert.notEqual(process.pid,protectedPid);
  for(const directory of ['browser','logs','crashes'])fs.mkdirSync(path.join(profile,directory),{recursive:true});
  app.setPath('userData',profile);app.setPath('sessionData',path.join(profile,'browser'));
  app.setPath('logs',path.join(profile,'logs'));app.setPath('crashDumps',path.join(profile,'crashes'));
  app.commandLine.appendSwitch('disable-background-networking');
  const meta=globalThis.__tgNativeProbe={profile,partition,appPath:app.getAppPath(),productionDataGuard:process.env.FREE_REBUILD_DATA_DIR,offline:process.env.FREE_TG_NATIVE_PROBE_OFFLINE==='1',pid:process.pid,network:{allowed:{},blocked:{}},loadFailures:[],mainFramePolicy:'https://web.telegram.org/k/ only'};
  await app.whenReady();
  const ses=session.fromPartition(partition);
  ses.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
  ses.setPermissionCheckHandler(()=>false);
  const bump=(kind,key)=>meta.network[kind][key]=(meta.network[kind][key]||0)+1;
  ses.webRequest.onBeforeRequest({urls:['<all_urls>']},(details,callback)=>{
    let url;try{url=new URL(details.url);}catch{return callback({cancel:true});}
    if(!['http:','https:','ws:','wss:'].includes(url.protocol))return callback({cancel:false});
    const official=/^(?:[^.]+\.)*telegram\.org$/.test(url.hostname)||/^(?:[^.]+\.)*telegram-cdn\.org$/.test(url.hostname);
    const allowed=!meta.offline&&['https:','wss:'].includes(url.protocol)&&official;
    bump(allowed?'allowed':'blocked',url.origin);callback({cancel:!allowed});
  });
  const win=new BrowserWindow({show:false,width:1100,height:800,webPreferences:{partition,nodeIntegration:false,contextIsolation:true,sandbox:true,spellcheck:false}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',(event,url)=>{try{const value=new URL(url);if(value.origin!=='https://web.telegram.org'||!value.pathname.startsWith('/k/'))event.preventDefault();}catch{event.preventDefault();}});
  win.webContents.on('did-fail-load',(_event,code,description,_url,isMainFrame)=>{if(isMainFrame)meta.loadFailures.push({code,description:String(description).slice(0,180)});});
  win.webContents.on('will-attach-webview',event=>event.preventDefault());
  app.on('window-all-closed',()=>app.quit());
  // Attach the controller to about:blank first. Session offline must apply
  // before the first Telegram navigation, not before DevTools can attach.
  globalThis.__tgNativeProbeStart=async()=>{
    assert.equal(meta.startCalled,undefined,'The official page is loaded only once per process');meta.startCalled=true;
    if(meta.offline){ses.enableNetworkEmulation({offline:true});meta.offlineEmulationEnabled=true;}
    try{await bounded(win.loadURL(target),'Official first navigation',30000);return {ok:true};}catch(error){meta.loadError=safeError(error);win.webContents.stop();return {ok:false,error:meta.loadError};}
  };
  await bounded(win.loadURL('about:blank'),'Local control page navigation',10000);
}

// This function runs only in the fresh anonymous official page. It reads a
// fixed I18n whitelist, never enumerates globals, inputs or the document.
function pageSnapshot({keys,names}){
  if(location.origin!=='https://web.telegram.org'||!location.pathname.startsWith('/k/'))throw Error('Unexpected probe origin');
  const describe=(object,key)=>{
    let current=object,depth=0;
    while(current&&depth<3){const d=Object.getOwnPropertyDescriptor(current,key);if(d)return {own:depth===0,depth,kind:Object.hasOwn(d,'value')?'data':'accessor',valueType:Object.hasOwn(d,'value')?typeof d.value:null,writable:Object.hasOwn(d,'writable')?d.writable:null,configurable:d.configurable,enumerable:d.enumerable,getter:typeof d.get==='function',setter:typeof d.set==='function'};current=Object.getPrototypeOf(current);depth++;}
    return null;
  };
  const i18n=window.I18n,descriptors={windowI18n:describe(window,'I18n')};
  const result={origin:location.origin,pathname:location.pathname,documentReadyState:document.readyState,visibilityState:document.visibilityState,available:!!i18n,descriptors,methodTypes:{},language:{},strings:null,labels:{},publicAssets:[]};
  if(!i18n)return result;
  for(const name of names){descriptors[name]=describe(i18n,name);result.methodTypes[name]=typeof i18n[name];}
  for(const [key,name]of [['requested','getLastRequestedLangCode'],['normalized','getLastRequestedNormalizedLangCode'],['applied','getLastAppliedLangCode']]){
    if(typeof i18n[name]==='function'){const value=i18n[name]();result.language[key]=typeof value==='string'?value.slice(0,100):null;}
  }
  descriptors.strings=describe(i18n,'strings');
  const strings=i18n.strings;
  if(strings){
    result.strings={instanceofMap:strings instanceof Map,tag:Object.prototype.toString.call(strings),getType:typeof strings.get,size:null};
    try{result.strings.size=strings.size;}catch{result.strings.sizeError=true;}
    if(typeof strings.get==='function')for(const key of keys){
      const value=strings.get(key);
      result.labels[key]=value?{type:typeof value._==='string'?value._.slice(0,50):null,value:typeof value.value==='string'?value.value.slice(0,500):null}:null;
    }
  }
  // Only public static JS filenames; no query strings or arbitrary URLs.
  result.publicAssets=performance.getEntriesByType('resource').map(entry=>{try{const u=new URL(entry.name);return u.origin===location.origin&&/\/(?:index|langPack|commonStateStorage|userAgent|app)-[^/]+\.js$/.test(u.pathname)?u.pathname:null;}catch{return null;}}).filter(Boolean).slice(0,12);
  return result;
}

async function pageApply({langCode,timeoutMs}){
  if(location.origin!=='https://web.telegram.org'||!location.pathname.startsWith('/k/'))throw Error('Unexpected native-call origin');
  if(!/^[a-zA-Z][a-zA-Z0-9_-]{0,99}$/.test(langCode))throw Error('Invalid baseline language code');
  const native=window.I18n?.getLangPackAndApply;
  if(typeof native!=='function')throw Error('Native language function unavailable');
  let timer;
  const summarizeError=error=>({name:String(error?.name||'Error').slice(0,80),code:String(error?.type||error?.code||'').slice(0,120),message:String(error?.message||error).replace(/(?:https?|wss?):\/\/[^\s"'<>]+/g,'[url]').slice(0,300)});
  // A timeout records an unconfirmed operation, not cancellation. The driver
  // ends this owned process before making any subsequent native call.
  try{return await Promise.race([
    Promise.resolve().then(()=>Reflect.apply(native,window.I18n,[langCode,true])).then(pack=>({status:'fulfilled',pack:{lang_code:typeof pack?.lang_code==='string'?pack.lang_code.slice(0,100):null,version:Number.isSafeInteger(pack?.version)?pack.version:null,from_version:Number.isSafeInteger(pack?.from_version)?pack.from_version:null,stringCount:Array.isArray(pack?.strings)?pack.strings.length:null}}),error=>({status:'rejected',error:summarizeError(error)})),
    new Promise(resolve=>{timer=setTimeout(()=>resolve({status:'timeout',cancelled:false,timeoutMs}),timeoutMs);})
  ]);}finally{clearTimeout(timer);}
}

function processPreflight(){
  const script="[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$ErrorActionPreference='Stop';try{$prefix=$env:FREE_TG_NATIVE_PROBE_ROOT+[IO.Path]::DirectorySeparatorChar;$all=@(Get-CimInstance Win32_Process -Filter \"Name = 'electron.exe' OR Name = 'Free-Rebuild.exe'\");$mains=@($all|Where-Object{$_.CommandLine -notlike '*--type=*' -and ($_.ProcessId -eq 8624 -or -not $_.ExecutablePath -or $_.ExecutablePath.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase))});[ordered]@{projectMainIds=@($mains|ForEach-Object{[int]$_.ProcessId}|Sort-Object);protectedPidPresent=[bool](Get-Process -Id 8624 -ErrorAction SilentlyContinue);unreadableMainMetadata=@($mains|Where-Object{-not $_.ExecutablePath -or -not $_.CommandLine}).Count}|ConvertTo-Json -Compress}catch{[ordered]@{queryFailed=$true;errorType=$_.Exception.GetType().FullName;hresult=$_.Exception.HResult;errorId=$_.FullyQualifiedErrorId;message=$_.Exception.Message}|ConvertTo-Json -Compress;exit 2}";
  const result=spawnSync(path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-Command',script],{cwd:root,env:{...process.env,FREE_TG_NATIVE_PROBE_ROOT:root},encoding:'utf8',windowsHide:true,timeout:20000,maxBuffer:65536});
  if(result.error)return {passed:false,error:safeError(result.error)};
  try{const value=JSON.parse(result.stdout.trim().replace(/^\uFEFF/,''));if(result.status!==0||value.queryFailed)return {passed:false,exitCode:result.status,details:value};value.blockingMainIds=value.projectMainIds.filter(pid=>pid!==protectedPid);return {passed:value.blockingMainIds.length===0&&value.unreadableMainMetadata===0,...value};}catch(error){return {passed:false,exitCode:result.status,error:safeError(error),stderr:result.stderr.slice(0,450)};}
}

function ownedWindowsMain(mainPid,launcherPid,runtime){
  // Playwright's installed Windows launcher uses shell:true: app.process()
  // owns cmd.exe, while the dedicated app reports its Electron child PID.
  const script="[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$ErrorActionPreference='Stop';try{$p=Get-CimInstance Win32_Process -Filter ('ProcessId = '+[int]$env:FREE_TG_NATIVE_MAIN_PID);$l=Get-CimInstance Win32_Process -Filter ('ProcessId = '+[int]$env:FREE_TG_NATIVE_LAUNCHER_PID);[ordered]@{mainPid=[int]$p.ProcessId;parentPid=[int]$p.ParentProcessId;launcherPid=[int]$l.ProcessId;launcherName=$l.Name;executableMatches=[string]::Equals($p.ExecutablePath,$env:FREE_TG_NATIVE_EXE,[StringComparison]::OrdinalIgnoreCase);passed=($p.Name -eq 'electron.exe' -and $l.Name -eq 'cmd.exe' -and $p.ParentProcessId -eq $l.ProcessId -and [string]::Equals($p.ExecutablePath,$env:FREE_TG_NATIVE_EXE,[StringComparison]::OrdinalIgnoreCase))}|ConvertTo-Json -Compress}catch{[ordered]@{passed=$false;errorId=$_.FullyQualifiedErrorId;message=$_.Exception.Message}|ConvertTo-Json -Compress;exit 2}";
  const result=spawnSync(path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-Command',script],{cwd:root,env:{...process.env,FREE_TG_NATIVE_MAIN_PID:String(mainPid),FREE_TG_NATIVE_LAUNCHER_PID:String(launcherPid),FREE_TG_NATIVE_EXE:runtime},encoding:'utf8',windowsHide:true,timeout:20000,maxBuffer:65536});
  if(result.error)return {passed:false,error:safeError(result.error)};
  try{return {...JSON.parse(result.stdout.trim().replace(/^\uFEFF/,'')),exitCode:result.status};}catch(error){return {passed:false,error:safeError(error),exitCode:result.status};}
}

async function driver(){
  assert.ok(process.argv.every((value,index)=>index<2||['--preflight','--run'].includes(value)),'Only --preflight or --run is accepted');
  assert.ok(!(process.argv.includes('--run')&&process.argv.includes('--preflight')),'Choose one mode');
  fs.mkdirSync(base,{recursive:true});
  const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile');fs.mkdirSync(profile);
  const partition='persist:tg-native-probe-'+path.basename(output),reportFile=path.join(output,'results.json');
  const report={startedAt:new Date().toISOString(),mode:process.argv.includes('--run')?'live':'preflight-only',target,profile,partition,protectedPids:[protectedPid],originalExecuted:false,productionMainLoaded:false,realDataTouched:false,loginAttempted:false,phoneEntered:false,messageSent:false,qrTokenOrDomCaptured:false,nativeLogicPatched:false,pids:[],launcherPids:[],phases:[],passed:false};
  const save=()=>fs.writeFileSync(reportFile,JSON.stringify(report,null,2));
  let app,appChild,page,lockFd,baseline,lastSnapshot,appliedAttempted=false;
  const lock=path.join(base,'.active-probe.json');
  const ownRuntime=path.join(output,'runtime'),runtime=path.join(ownRuntime,'electron.exe');
  function prepareRuntime(){
    // Fixed Electron distribution whitelist, matching scripts/package.cjs.
    // Never traverse or link runtime/resources/app, logs, profiles or src.
    const files=['chrome_100_percent.pak','chrome_200_percent.pak','d3dcompiler_47.dll','dxcompiler.dll','dxil.dll','electron.exe','ffmpeg.dll','icudtl.dat','LICENSE','LICENSES.chromium.html','resources.pak','snapshot_blob.bin','v8_context_snapshot.bin','version','vk_swiftshader_icd.json','vk_swiftshader.dll','vulkan-1.dll'];
    fs.mkdirSync(ownRuntime);for(const file of files)fs.linkSync(path.join(root,'runtime',file),path.join(ownRuntime,file));
    const locales=path.join(ownRuntime,'locales');fs.mkdirSync(locales);
    for(const item of fs.readdirSync(path.join(root,'runtime','locales'),{withFileTypes:true})){assert.ok(item.isFile()&&item.name.endsWith('.pak'),'Unexpected Electron locale file');fs.linkSync(path.join(root,'runtime','locales',item.name),path.join(locales,item.name));}
    const entry=path.join(ownRuntime,'resources','app');fs.mkdirSync(entry,{recursive:true});
    fs.writeFileSync(path.join(entry,'package.json'),JSON.stringify({name:'tg-localization-native-probe',version:'1.0.0',main:'index.cjs'}));
    fs.writeFileSync(path.join(entry,'index.cjs'),'process.argv.push("--probe-child");\nrequire('+JSON.stringify(__filename)+');\n');
    const syntax=spawnSync(process.execPath,['--check',path.join(entry,'index.cjs')],{encoding:'utf8',windowsHide:true});assert.equal(syntax.status,0,'Dedicated entry syntax check failed');
    report.runtimeIsolation={executablePath:runtime,appEntry:entry,hardLinkedDistributionOnly:true,sourceAppExcluded:true,productionDataGuard:path.join(profile,'production-guard')};
  }
  const log=value=>console.log(JSON.stringify(value));
  async function until(fn,label,timeout=90000){
    const end=Date.now()+timeout;let last;
    while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(error){last=safeError(error);}await delay(250);}
    const error=Error(label+' timed out');error.code='PROBE_TIMEOUT';error.last=last;throw error;
  }
  const snapshot=async()=>lastSnapshot=await page.evaluate(pageSnapshot,{keys:publicKeys,names:methods});
  async function ready(){return until(async()=>{const s=await snapshot();return methods.every(name=>s.methodTypes[name]==='function')&&s.strings?.instanceofMap&&s.strings.size>0&&s.language.applied&&s.language.requested===s.language.applied?s:null;},'Whitelisted I18n readiness');}
  async function visibleLabels(s){
    const values=[];
    for(const key of publicKeys){const text=s.labels[key]?.value;if(!text||/[<>%]|\n/.test(text))continue;const locator=page.getByText(text,{exact:true});const count=await locator.count();let visible=false;for(let i=0;i<Math.min(count,5);i++)if(await locator.nth(i).isVisible()){visible=true;break;}values.push({key,value:text,matchedCount:count,visible});}
    return values;
  }
  async function launch(phase,offline=false){
    const check=processPreflight();report.phases.push({phase:phase+'-process-preflight',...check});save();assert.ok(check.passed,'Another project Electron main is active or CIM metadata is unavailable');
    let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
    const env={...process.env,FREE_TG_NATIVE_PROBE_PROFILE:profile,FREE_TG_NATIVE_PROBE_PARTITION:partition,FREE_TG_NATIVE_PROBE_OFFLINE:offline?'1':'0'};
    for(const key of Object.keys(env))if(key==='ELECTRON_RUN_AS_NODE'||key==='NODE_OPTIONS'||key.startsWith('FREE_REBUILD_')||key.startsWith('FREE_CHAT_'))delete env[key];
    env.FREE_REBUILD_DATA_DIR=path.join(profile,'production-guard');
    app=await pw._electron.launch({executablePath:runtime,cwd:output,env,timeout:30000});
    appChild=app.process();const launcherPid=appChild.pid;assert.notEqual(launcherPid,protectedPid);report.launcherPids.push(launcherPid);save();page=await app.firstWindow({timeout:30000});page.setDefaultTimeout(12000);
    lastSnapshot=null;
    const context=await app.evaluate(()=>({profile:globalThis.__tgNativeProbe?.profile,partition:globalThis.__tgNativeProbe?.partition,pid:process.pid,offline:globalThis.__tgNativeProbe?.offline}));
    assert.equal(path.resolve(context.profile),profile);assert.equal(context.partition,partition);assert.equal(context.offline,offline);assert.notEqual(context.pid,protectedPid);
    const ownership=ownedWindowsMain(context.pid,launcherPid,runtime);report.phases.push({phase:phase+'-process-ownership',...ownership});save();assert.ok(ownership.passed&&ownership.exitCode===0,'Dedicated Electron main must belong to the owned Windows launcher and exact runtime');
    report.pids.push(context.pid);report.phases.push({phase:phase+'-launch',launcherPid,...context});save();log({phase,offline,pid:context.pid,launcherPid});
    const navigation=await bounded(app.evaluate(()=>globalThis.__tgNativeProbeStart()),'Controlled first navigation',35000);report.phases.push({phase:phase+'-first-navigation',...navigation});save();if(!navigation.ok){const error=Error('Official first navigation failed: '+navigation.error.message);error.code=navigation.error.code;throw error;}
  }
  async function shutdown(phase){
    if(!app)return;const owned=app,child=appChild;assert.notEqual(child.pid,protectedPid);
    try{report.phases.push({phase:phase+'-network-and-load',...await bounded(owned.evaluate(()=>globalThis.__tgNativeProbe),'Owned main metadata',5000)});}catch(error){report.phases.push({phase:phase+'-metadata-error',error:safeError(error)});}
    await bounded(owned.evaluate(({app})=>app.quit()),'Owned app quit request',5000).catch(()=>{});
    await until(()=>child.exitCode!==null,phase+' normal quit',20000);assert.equal(child.exitCode,0);report.phases.push({phase:phase+'-normal-quit',pid:child.pid,exitCode:child.exitCode});app=null;appChild=null;page=null;save();
  }
  async function collect(phase,expected,requireChinese=false){
    const s=await ready();const item={phase,snapshot:s,publicLoginUI:await visibleLabels(s)};report.phases.push(item);save();
    if(expected){assert.equal(s.language.requested,expected);assert.equal(s.language.applied,expected);}
    await until(async()=>{item.publicLoginUI=await visibleLabels(s);return item.publicLoginUI.some(label=>label.visible);},'Exact public login label readiness',60000);save();
    if(requireChinese)assert.ok(item.publicLoginUI.some(label=>label.visible&&/[\u3400-\u9fff]/.test(label.value)),'No exact Chinese public login label is visible');
    return s;
  }
  async function apply(phase,langCode){
    const result=await page.evaluate(pageApply,{langCode,timeoutMs:90000});report.phases.push({phase,requestedCode:langCode,...result});save();
    assert.equal(result.status,'fulfilled',phase+' native result '+result.status);assert.equal(result.pack.lang_code,langCode);return result;
  }
  try{
    prepareRuntime();
    const pwPath=(()=>{try{return require.resolve('playwright');}catch{return require.resolve(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}})();
    report.preflight={runtimeExists:fs.existsSync(runtime),nodeVersion:process.version,playwrightResolved:pwPath,profileInitiallyEmpty:fs.readdirSync(profile).length===0,processes:processPreflight(),lockPresent:fs.existsSync(lock)};save();
    assert.ok(report.preflight.runtimeExists&&report.preflight.profileInitiallyEmpty);assert.ok(report.preflight.processes.passed,'Electron/CIM preflight blocked');assert.equal(report.preflight.lockPresent,false,'Another native probe owns the lock');
    if(report.mode==='preflight-only'){report.preflight.passed=true;report.status='prepared-not-executed';return;}
    lockFd=fs.openSync(lock,'wx');fs.writeFileSync(lockFd,JSON.stringify({pid:process.pid,output,startedAt:report.startedAt}));
    await launch('initial-online');const initial=await collect('initial-native-state');baseline=initial.language.applied;report.baseline={applied:baseline,requested:initial.language.requested,alreadyChinese:baseline==='zh-hans'};save();
    assert.match(baseline,/^[a-zA-Z][a-zA-Z0-9_-]{0,99}$/);await delay(300);assert.equal((await ready()).language.applied,baseline,'Initial applied language changed before capture');
    appliedAttempted=true;await apply('apply-zh-hans','zh-hans');await collect('after-native-Chinese','zh-hans',true);await shutdown('Chinese-online');
    await launch('Chinese-online-restart');await collect('Chinese-online-restart-state','zh-hans',true);await shutdown('Chinese-online-restart');
    await launch('Chinese-offline-restart',true);await collect('Chinese-offline-restart-state','zh-hans',true);await shutdown('Chinese-offline-restart');
    report.ChinesePersistenceVerified=true;
  }catch(error){report.error=safeError(error);if(error.last)report.error.last=error.last;if(lastSnapshot)report.lastSnapshot=lastSnapshot;report.status='failed-or-environment-blocked';process.exitCode=1;}
  finally{
    // Never restore while an earlier native call may still run in this page.
    // This is a disposable anonymous profile, but restore its actual baseline.
    if(app)try{await shutdown('before-restore');}catch(error){report.quitError=safeError(error);if(appChild?.pid!==protectedPid)try{await bounded(app.close(),'Owned controller close',10000);}catch{}app=null;appChild=null;page=null;}
    if(report.mode==='live'&&baseline&&appliedAttempted){
      try{
        await launch('baseline-restore-online');await ready();await apply('restore-actual-baseline',baseline);await collect('restored-native-state',baseline);await shutdown('baseline-restore');
        await launch('baseline-restore-restart');await collect('baseline-restored-after-restart',baseline);await shutdown('baseline-restore-restart');report.baselineRestoredAndRestarted=true;
      }catch(error){report.restoreError=safeError(error);if(lastSnapshot)report.restoreLastSnapshot=lastSnapshot;process.exitCode=1;}
    }
    if(app&&appChild?.pid!==protectedPid){try{await shutdown('final');}catch(error){report.finalQuitError=safeError(error);try{await bounded(app.close(),'Final owned controller close',10000);}catch{}}}
    if(lockFd!==undefined){fs.closeSync(lockFd);fs.unlinkSync(lock);}
    report.finishedAt=new Date().toISOString();report.passed=report.mode==='live'&&!report.error&&!report.restoreError&&!report.quitError&&!report.finalQuitError&&report.ChinesePersistenceVerified===true&&report.baselineRestoredAndRestarted===true;
    if(report.passed)report.status='anonymous-native-language-and-restarts-verified';
    report.notCovered=['Free original dictionary equivalence','real login or messages','manual-language-change provenance interception','production integration','all UI keys or long-running stability'];save();log({passed:report.passed,status:report.status,output,error:report.error||null,restoreError:report.restoreError||null});
  }
}

if(process.versions.electron&&process.argv.includes('--probe-child'))electronEntry().catch(error=>{console.error(JSON.stringify(safeError(error)));process.exitCode=1;});
else if(require.main===module)driver().catch(error=>{console.error(JSON.stringify(safeError(error)));process.exitCode=1;});
module.exports={pageSnapshot,pageApply,processPreflight,ownedWindowsMain,bounded,publicKeys,methods};
