'use strict';
// Explicit anonymous production-path acceptance. Default/--preflight never
// starts Electron. No original Free execution, real profile, login input,
// screenshots, QR/token, request body/query or full DOM capture.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const probe=require('./tg-localization-native-probe.cjs');
const root=path.resolve(__dirname,'..'),base=path.join(root,'output','telegram-localization-live');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const cleanError=error=>({name:String(error?.name||'Error').slice(0,80),code:String(error?.code||'').slice(0,80),message:String(error?.message||error).replace(/(?:https?|wss?):\/\/[^\s"'<>]+/g,value=>{try{return new URL(value).origin;}catch{return '[url]';}}).slice(0,700)});
const sourceFiles=['src/main.cjs','src/core.cjs','src/preload.cjs','src/chat-preload.cjs','src/chat-bridge.cjs','src/telegram-localization.cjs','src/telegram-localization-bridge.cjs','src/renderer/app.js','src/renderer/index.html'];
const sourceHashes=()=>Object.fromEntries(sourceFiles.map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const endpointEvidence={ref:'b494470fa4ebbd7bb64fa9378f202944dc8158fd',sources:[
  {path:'src/lib/mtproto/dcConfigurator.ts',blob:'efc14363752c20b3b7879fc7bb564957e63e3980',lines:[30,62,106,125],url:'https://github.com/morethanwords/tweb/blob/b494470fa4ebbd7bb64fa9378f202944dc8158fd/src/lib/mtproto/dcConfigurator.ts#L30'},
  {path:'src/lib/mtproto/transports/http.ts',blob:'428f9d8767a9f56d601c297ff061a4a11ecd6751',lines:[42,55],url:'https://github.com/morethanwords/tweb/blob/b494470fa4ebbd7bb64fa9378f202944dc8158fd/src/lib/mtproto/transports/http.ts#L42'},
  {path:'src/lib/mtproto/transports/websocket.ts',blob:'fa10ae25b09731f9d73aa13660627d0943117d41',lines:[50,56],url:'https://github.com/morethanwords/tweb/blob/b494470fa4ebbd7bb64fa9378f202944dc8158fd/src/lib/mtproto/transports/websocket.ts#L50'}
],note:'固定源码实际有多DC/WS/HTTPS重试；block全部ws/wss、非GET/HEAD、已证api路径及非静态GET，不仅封某一DC。计数不含URL query/body。'};

async function productionBootstrap(){
  const {app,session}=require('electron');
  const output=path.resolve(process.env.FREE_TG_LIVE_OUTPUT||''),guard=path.join(output,'profile','production-guard');
  assert.equal(path.dirname(output),base);assert.ok(path.basename(output).startsWith('run-'));
  assert.equal(process.env.FREE_REBUILD_DATA_DIR,guard);assert.notEqual(process.pid,8624);
  assert.equal(path.resolve(app.getAppPath()),path.join(output,'runtime','resources','app'));
  const browser=path.join(guard,'browser');fs.mkdirSync(browser,{recursive:true});app.setPath('userData',browser);app.setPath('sessionData',browser);
  const mode=process.env.FREE_TG_LIVE_MODE,accountId=process.env.FREE_TG_LIVE_ACCOUNT_ID||'';
  assert.ok(['online','native-api-blocked'].includes(mode));assert.ok(!accountId||uuid(accountId));if(mode==='native-api-blocked')assert.ok(uuid(accountId));
  const meta=globalThis.__telegramLocalizationLive={pid:process.pid,guard,mode,accountId,partition:accountId?'persist:free-rebuild-'+accountId:null,appPath:app.getAppPath(),gateInstalledBeforeProductionMain:false,targetStats:null};
  const stats=new WeakMap();let targetSession;
  function install(ses){
    if(stats.has(ses))return stats.get(ses);
    const record={allowedStatic:0,allowedRpc:0,blockedRpc:0,blockedUnknownGet:0,blockedNonOfficial:0,rules:{websocket:0,postOrOtherMethod:0,nativeApiPath:0},apiBlocked:false};stats.set(ses,record);
    ses.webRequest.onBeforeRequest({urls:['<all_urls>']},(details,callback)=>{
      let url;try{url=new URL(details.url);}catch{return callback({cancel:true});}
      if(!['http:','https:','ws:','wss:'].includes(url.protocol))return callback({cancel:false});
      const official=/^(?:[^.]+\.)*telegram\.org$/.test(url.hostname)||/^(?:[^.]+\.)*telegram-cdn\.org$/.test(url.hostname);
      if(!official||!['https:','wss:'].includes(url.protocol)){record.blockedNonOfficial++;return callback({cancel:true});}
      const socket=['ws:','wss:'].includes(url.protocol),otherMethod=!['GET','HEAD'].includes(details.method);
      const apiPath=/^\/api(?:ws(?:_test)?(?:_premium)?|w(?:_test)?1)\/?$/.test(url.pathname);
      const rule=socket?'websocket':otherMethod?'postOrOtherMethod':apiPath?'nativeApiPath':null;
      const blocked=mode==='native-api-blocked'&&ses===targetSession;record.apiBlocked=blocked;
      if(rule){record.rules[rule]++;record[blocked?'blockedRpc':'allowedRpc']++;return callback({cancel:blocked});}
      const staticResource=/^\/k\/?$/.test(url.pathname)||/\.(?:html?|m?js|css|woff2?|ttf|otf|eot|svg|png|jpe?g|gif|webp|avif|ico|json|webmanifest|wasm|tgs|lottie|webm|mp4|ogg|mp3)$/i.test(url.pathname);
      if(blocked&&!staticResource){record.blockedUnknownGet++;return callback({cancel:true});}
      record.allowedStatic++;return callback({cancel:false});
    });
    return record;
  }
  // Register before production main. Install the exact persisted partition at
  // app.ready, then require main, so startup guest requests cannot race this.
  app.on('session-created',install);await app.whenReady();install(session.defaultSession);
  globalThis.__telegramLocalizationSelectPartition=id=>{assert.ok(uuid(id));if(accountId)assert.equal(id,accountId);targetSession=session.fromPartition('persist:free-rebuild-'+id);meta.accountId=id;meta.partition='persist:free-rebuild-'+id;meta.targetStats=install(targetSession);meta.targetStats.apiBlocked=mode==='native-api-blocked';return {partition:meta.partition,apiBlocked:meta.targetStats.apiBlocked};};
  if(accountId)globalThis.__telegramLocalizationSelectPartition(accountId);
  meta.gateInstalledBeforeProductionMain=true;
  require(path.join(root,'src','main.cjs'));
  meta.productionMainRequired=true;
}

// Fixed read only: no enumeration of keys, records, other databases or fields.
async function langPackMetadata(){
  if(location.origin!=='https://web.telegram.org'||!/^\/k(?:\/|$)/.test(location.pathname))throw Error('Unexpected language metadata origin');
  if(typeof indexedDB.databases!=='function')throw Error('IndexedDB database metadata unavailable');
  const databases=await indexedDB.databases();if(!databases.some(item=>item.name==='tweb-common'))return {database:'tweb-common',store:'session',key:'langPack',exists:false};
  return new Promise(resolve=>{
    let db,finished=false;const finish=value=>{if(finished)return;finished=true;clearTimeout(timer);db?.close();resolve({database:'tweb-common',store:'session',key:'langPack',...value});};
    const timer=setTimeout(()=>finish({error:'fixed-langpack-read-timeout'}),10000),request=indexedDB.open('tweb-common');
    request.onupgradeneeded=()=>{request.transaction.abort();finish({exists:false,error:'database-disappeared'});};request.onblocked=()=>finish({error:'fixed-database-blocked'});request.onerror=()=>finish({error:'fixed-database-open-failed'});
    request.onsuccess=()=>{db=request.result;if(finished){db.close();return;}if(!db.objectStoreNames.contains('session'))return finish({exists:false,error:'fixed-store-missing'});
      const transaction=db.transaction('session','readonly'),read=transaction.objectStore('session').get('langPack');read.onerror=()=>finish({error:'fixed-langpack-read-failed'});
      read.onsuccess=()=>{const value=read.result;finish(value?{exists:true,lang_code:typeof value.lang_code==='string'?value.lang_code.slice(0,100):null,version:Number.isSafeInteger(value.version)?value.version:null,stringCount:Array.isArray(value.strings)?value.strings.length:null}:{exists:false});};
    };
  });
}

function forceExactOwnedMain(mainPid,launcherPid,runtime){
  assert.ok(Number.isSafeInteger(mainPid)&&mainPid>0&&mainPid!==8624);assert.ok(Number.isSafeInteger(launcherPid)&&launcherPid!==8624);
  const script="[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$ErrorActionPreference='Stop';$p=Get-CimInstance Win32_Process -Filter ('ProcessId = '+[int]$env:FREE_TG_LIVE_MAIN_PID);if(-not $p){[ordered]@{alreadyExited=$true;passed=$true}|ConvertTo-Json -Compress;exit 0};if($p.ProcessId -eq 8624 -or $p.Name -ne 'electron.exe' -or $p.ParentProcessId -ne [int]$env:FREE_TG_LIVE_LAUNCHER_PID -or -not [string]::Equals($p.ExecutablePath,$env:FREE_TG_LIVE_EXE,[StringComparison]::OrdinalIgnoreCase)){throw 'Exact owned process mismatch; nothing stopped'};Stop-Process -Id $p.ProcessId -Force;[ordered]@{stoppedOwnedMainPid=[int]$p.ProcessId;passed=$true;forced=$true}|ConvertTo-Json -Compress";
  const value=spawnSync(path.join(process.env.SystemRoot||'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-Command',script],{cwd:root,env:{...process.env,FREE_TG_LIVE_MAIN_PID:String(mainPid),FREE_TG_LIVE_LAUNCHER_PID:String(launcherPid),FREE_TG_LIVE_EXE:runtime},encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:65536});
  if(value.error||value.status!==0)return {passed:false,error:cleanError(value.error||Error('Exact cleanup CIM exit '+value.status))};
  try{return JSON.parse(value.stdout.trim().replace(/^\uFEFF/,''));}catch(error){return {passed:false,error:cleanError(error)};}
}

async function driver(){
  assert.ok(process.argv.slice(2).every(value=>['--run','--preflight','--canonical-url'].includes(value)));assert.ok(!(process.argv.includes('--run')&&process.argv.includes('--preflight')));
  const canonicalURL=process.argv.includes('--canonical-url');
  fs.mkdirSync(base,{recursive:true});const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),guard=path.join(profile,'production-guard'),runtimeDir=path.join(output,'runtime'),runtime=path.join(runtimeDir,'electron.exe');fs.mkdirSync(profile);
  const report={startedAt:new Date().toISOString(),mode:process.argv.includes('--run')?'live':'preflight-only',canonicalURL,accountURL:canonicalURL?'https://web.telegram.org/k/':'platform-default',urlScope:canonicalURL?'Explicit canonical URL comparison; does not accept the platform default redirect path.':'Unmodified platform default URL',output,profile,guard,protectedPids:[8624],originalExecuted:false,realDataTouched:false,loginAttempted:false,phoneEntered:false,messageSent:false,qrTokenOrDomCaptured:false,productionMainRequired:false,endpointEvidence,phases:[],pids:[],launcherPids:[],passed:false};
  const file=path.join(output,'results.json'),save=()=>fs.writeFileSync(file,JSON.stringify(report,null,2));
  let app,child,page,guest,mainPid,accountId,baseline,boot=0,lockFd,complete=false;
  const lock=path.join(base,'.active-live.json');
  function prepare(){
    const files=['chrome_100_percent.pak','chrome_200_percent.pak','d3dcompiler_47.dll','dxcompiler.dll','dxil.dll','electron.exe','ffmpeg.dll','icudtl.dat','LICENSE','LICENSES.chromium.html','resources.pak','snapshot_blob.bin','v8_context_snapshot.bin','version','vk_swiftshader_icd.json','vk_swiftshader.dll','vulkan-1.dll'];fs.mkdirSync(runtimeDir);
    for(const name of files)fs.linkSync(path.join(root,'runtime',name),path.join(runtimeDir,name));fs.mkdirSync(path.join(runtimeDir,'locales'));
    for(const item of fs.readdirSync(path.join(root,'runtime/locales'),{withFileTypes:true})){assert.ok(item.isFile()&&item.name.endsWith('.pak'));fs.linkSync(path.join(root,'runtime/locales',item.name),path.join(runtimeDir,'locales',item.name));}
    const entry=path.join(runtimeDir,'resources/app');fs.mkdirSync(entry,{recursive:true});fs.writeFileSync(path.join(entry,'package.json'),JSON.stringify({name:'telegram-localization-live-acceptance',version:'1.0.0',main:'index.cjs'}));
    fs.writeFileSync(path.join(entry,'index.cjs'),'process.argv.push("--production-probe-child");\nrequire('+JSON.stringify(__filename)+');\n');
    const syntax=spawnSync(process.execPath,['--check',path.join(entry,'index.cjs')],{windowsHide:true,encoding:'utf8'});assert.equal(syntax.status,0);
    report.runtimeIsolation={runtime,entry,officialHardLinksOnly:true,sourceResourcesAppExcluded:true,fixedProductionDataDir:guard};
  }
  async function until(fn,label,timeout=120000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(error){last=cleanError(error);}await wait(250);}const error=Error(label+' timed out');error.code='LIVE_ACCEPTANCE_TIMEOUT';error.last=last;throw error;}
  const invoke=(action,input={})=>probe.bounded(page.evaluate(({action,input})=>free.invoke(action,input),{action,input}),'Production IPC '+action,30000);
  const state=()=>invoke('getState');
  const snapshot=()=>probe.bounded(guest.evaluate(probe.pageSnapshot,{keys:probe.publicKeys,names:probe.methods}),'Native snapshot',10000);
  const metadata=()=>probe.bounded(guest.evaluate(langPackMetadata),'Fixed IndexedDB langPack metadata',15000);
  const view=()=>page.evaluate(id=>{if(typeof currentView==='undefined'||currentView.accountId!==id)return null;return {accountId:currentView.accountId,viewId:currentView.viewId,navigationRevision:currentView.navigationRevision,loading:currentView.loading,telegramLocalization:currentView.telegramLocalization??null};},accountId);
  async function attachGuest(){
    await page.getByTestId('nav-workspace').click();guest=await until(()=>{const candidates=app.context().pages().filter(candidate=>{try{const url=new URL(candidate.url());return candidate!==page&&url.origin==='https://web.telegram.org'&&/^\/k(?:\/|$)/.test(url.pathname);}catch{return false;}});assert.ok(candidates.length<=1,'Only one anonymous TGK guest may exist');return candidates[0];},'Anonymous TGK guest');guest.setDefaultTimeout(12000);
    const identity=await probe.bounded(app.evaluate(({session},{id})=>{const selected=globalThis.__telegramLocalizationSelectPartition(id);return {...selected,storagePath:session.fromPartition(selected.partition).storagePath};},{id:accountId}),'Explicit partition metadata',5000);
    assert.equal(identity.partition,'persist:free-rebuild-'+accountId);assert.ok(path.resolve(identity.storagePath).startsWith(path.join(guard,'browser')+path.sep));report.phases.push({phase:'partition',boot,...identity});save();
  }
  async function launch(label,mode='online'){
    const processes=probe.processPreflight();report.phases.push({phase:label+'-process-preflight',...processes});save();assert.ok(processes.passed,'Other Electron or unavailable CIM');
    let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
    const env={...process.env};for(const key of Object.keys(env))if(key==='ELECTRON_RUN_AS_NODE'||key==='NODE_OPTIONS'||key.startsWith('FREE_REBUILD_')||key.startsWith('FREE_CHAT_'))delete env[key];
    Object.assign(env,{FREE_REBUILD_DATA_DIR:guard,FREE_TG_LIVE_OUTPUT:output,FREE_TG_LIVE_MODE:mode,FREE_TG_LIVE_ACCOUNT_ID:accountId||''});
    app=await pw._electron.launch({executablePath:runtime,cwd:output,env,timeout:30000});child=app.process();assert.notEqual(child.pid,8624);report.launcherPids.push(child.pid);page=await app.firstWindow({timeout:30000});page.setDefaultTimeout(15000);
    const meta=await probe.bounded(app.evaluate(()=>globalThis.__telegramLocalizationLive),'Bootstrap identity',5000);assert.notEqual(meta.pid,8624);assert.equal(meta.guard,guard);assert.equal(meta.gateInstalledBeforeProductionMain,true);assert.equal(meta.productionMainRequired,true);report.productionMainRequired=true;
    const ownership=probe.ownedWindowsMain(meta.pid,child.pid,runtime);report.phases.push({phase:label+'-ownership',...ownership});save();assert.ok(ownership.passed&&ownership.exitCode===0);mainPid=meta.pid;report.pids.push(mainPid);boot++;
    await page.getByTestId('platform-demo').waitFor({timeout:30000});const s=await state();assert.equal(path.resolve(s.runtime.dataDir),guard);assert.equal(s.runtime.readOnlyInspection,false);report.phases.push({phase:label+'-production-state',boot,mode,dataDir:s.runtime.dataDir,tgChinese:s.settings.tgChinese,accountCount:s.accounts.length});save();console.log(JSON.stringify({phase:label,boot,mode,mainPid,launcherPid:child.pid}));
    if(accountId){assert.equal(s.accounts.length,1);assert.equal(s.accounts[0].id,accountId);assert.equal(s.accounts[0].platform,'telegram-k');await attachGuest();}
  }
  async function shutdown(label){
    if(!app)return;const own=app,cachedChild=child;assert.notEqual(cachedChild.pid,8624);
    try{report.phases.push({phase:label+'-network',...await probe.bounded(own.evaluate(()=>globalThis.__telegramLocalizationLive),'Network counters',5000)});}catch(error){report.phases.push({phase:label+'-metadata-error',error:cleanError(error)});}
    await probe.bounded(own.evaluate(({app})=>app.quit()),'Production app.quit',5000).catch(()=>{});await until(()=>cachedChild.exitCode!==null,'Normal owned process exit',20000);assert.equal(cachedChild.exitCode,0);report.phases.push({phase:label+'-normal-quit',mainPid,launcherPid:cachedChild.pid,exitCode:cachedChild.exitCode});app=null;child=null;page=null;guest=null;mainPid=null;save();
  }
  async function cleanup(label){
    if(!app)return;try{await shutdown(label);return;}catch(error){report.phases.push({phase:label+'-quit-error',error:cleanError(error)});}
    if(mainPid&&child){const exact=forceExactOwnedMain(mainPid,child.pid,runtime);report.phases.push({phase:label+'-exact-CIM-cleanup',...exact});if(!exact.passed)report.cleanupFailed=true;else report.forcedCleanup=true;}
    try{await probe.bounded(app.close(),'Owned controller cleanup',10000);}catch(error){report.phases.push({phase:label+'-controller-error',error:cleanError(error)});}app=null;child=null;page=null;guest=null;mainPid=null;save();
  }
  async function nativeReady(label,expected){
    const s=await until(async()=>{const value=await snapshot();return probe.methods.every(name=>value.methodTypes[name]==='function')&&value.strings?.instanceofMap&&value.strings.size>0&&value.language.applied&&value.language.applied===value.language.requested?value:null;},label+' native readiness');
    if(expected){assert.equal(s.language.applied,expected);assert.equal(s.language.requested,expected);}
    const text=s.labels['Login.QR.Title']?.value;assert.ok(typeof text==='string'&&text.length>0);await guest.getByText(text,{exact:true}).waitFor({state:'visible',timeout:60000});
    report.phases.push({phase:label,snapshot:s,publicLoginTitle:{key:'Login.QR.Title',value:text,visible:true},stored:await metadata(),view:await view()});save();return s;
  }
  async function status(label,expected,language){
    const v=await until(async()=>{const value=await view();return value?.telegramLocalization?.state===expected?value:null;},label+' production bridge '+expected,150000);
    if(expected==='ready'){assert.equal(v.telegramLocalization.appliedLanguage,'zh-hans');assert.equal(v.telegramLocalization.baselineLanguage,baseline);assert.equal(v.telegramLocalization.persisted,true);}
    await page.getByTestId('nav-workspace').click();await nativeReady(label+'-native',language);const stored=await metadata();assert.equal(stored.exists,true);assert.equal(stored.lang_code,language);assert.ok(Number.isSafeInteger(stored.version));assert.ok(stored.stringCount>0);report.phases.push({phase:label,view:v,fixedStoredMetadata:stored});save();
  }
  async function setting(enabled,label){
    await page.getByTestId('nav-settings').click();const before=(await state()).settings.tgChinese;await page.getByTestId(enabled?'setting-tg-chinese-on':'setting-tg-chinese-off').check();assert.equal((await state()).settings.tgChinese,before,'Radio edit alone must not save/apply');
    await page.getByTestId('save-settings').click();await until(async()=>(await state()).settings.tgChinese===enabled,label+' settings persisted');await page.getByTestId('save-settings').waitFor({state:'visible'});report.phases.push({phase:label,settingsSaved:enabled,statusState:await page.getByTestId('telegram-localization-status').getAttribute('data-state')});save();
  }
  async function failureEvidence(label){
    const item={phase:label};if(page&&accountId)try{item.view=await probe.bounded(view(),'Failure view metadata',5000);}catch(error){item.viewError=cleanError(error);}
    if(guest)for(const [field,read]of [['native',snapshot],['fixedStoredMetadata',metadata]])try{item[field]=await read();}catch(error){item[field+'Error']=cleanError(error);}report.phases.push(item);save();
  }
  try{
    prepare();const resolved=(()=>{try{return require.resolve('playwright');}catch{return require.resolve(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}})();
    report.preflight={passed:false,runtimeExists:fs.existsSync(runtime),emptyProfile:fs.readdirSync(profile).length===0,playwrightResolved:resolved,requiredSourcesPresent:sourceFiles.every(file=>fs.existsSync(path.join(root,file))),processes:probe.processPreflight(),lockPresent:fs.existsSync(lock)};save();assert.ok(report.preflight.runtimeExists&&report.preflight.emptyProfile&&report.preflight.requiredSourcesPresent&&report.preflight.processes.passed&&!report.preflight.lockPresent);report.preflight.passed=true;
    if(report.mode==='preflight-only'){report.status='prepared-not-executed';return;}
    lockFd=fs.openSync(lock,'wx');fs.writeFileSync(lockFd,JSON.stringify({pid:process.pid,output}));report.sourceBefore=sourceHashes();save();
    await launch('initial');assert.equal((await state()).accounts.length,0);assert.equal((await state()).settings.tgChinese,false);
    await invoke('saveAccount',{platform:'telegram-k',name:'匿名原生汉化验收',...(canonicalURL?{url:'https://web.telegram.org/k/'}:{}),translation:{incoming:false,outgoing:false,from:'auto',to:'zh',group:false}});accountId=(await state()).selectedId;assert.ok(uuid(accountId));report.accountId=accountId;report.partition='persist:free-rebuild-'+accountId;await attachGuest();
    const initial=await nativeReady('baseline');baseline=initial.language.applied;assert.match(baseline,/^[a-zA-Z][a-zA-Z0-9_-]{0,99}$/);await wait(500);assert.equal((await snapshot()).language.applied,baseline);assert.equal((await snapshot()).language.requested,baseline);report.baseline={language:baseline,from:'stable actual applied getter plus public login title'};save();
    await setting(true,'real-radio-enable-save');await status('enabled','ready','zh-hans');await shutdown('enabled');
    await launch('Chinese-online-restart');assert.equal((await state()).settings.tgChinese,true);await status('Chinese-online-restart','ready','zh-hans');await shutdown('Chinese-online-restart');
    try{
      await launch('native-api-blocked-restart','native-api-blocked');assert.equal((await state()).settings.tgChinese,true);await status('native-api-blocked-restart','ready','zh-hans');
      const counters=await app.evaluate(()=>globalThis.__telegramLocalizationLive);assert.equal(counters.partition,report.partition);assert.equal(counters.targetStats.apiBlocked,true);assert.equal(counters.targetStats.allowedRpc,0);assert.ok(counters.targetStats.blockedRpc>0,'Need observed native API blocking, not handler-registration alone');assert.ok(counters.targetStats.allowedStatic>0);report.apiBlockedPassed=true;report.phases.push({phase:'native-api-blocked-confirmed',counters,meaning:'Static network available; native MTProto unavailable. This is not whole-site offline support.'});save();await shutdown('native-api-blocked-restart');
    }catch(error){report.apiBlockedError=cleanError(error);if(error.last)report.apiBlockedError.last=error.last;await failureEvidence('native-api-blocked-failure-metadata');await cleanup('native-api-blocked-failed');}
    await launch('restore-online');await nativeReady('before-disable');await setting(false,'real-radio-disable-save');await status('disabled-restored','off',baseline);report.restoredViaRealUI=true;await shutdown('disabled-restored');
    await launch('baseline-off-restart');assert.equal((await state()).settings.tgChinese,false);await status('baseline-off-restart','off',baseline);report.restoredAfterNewProcess=true;await shutdown('baseline-off-restart');complete=true;
  }catch(error){report.error=cleanError(error);if(error.last)report.error.last=error.last;await failureEvidence('failure-metadata');process.exitCode=1;}
  finally{
    await cleanup('final');if(lockFd!==undefined){fs.closeSync(lockFd);fs.unlinkSync(lock);}
    if(report.mode==='live'){report.finalProcessCheck=probe.processPreflight();report.sourceAfter=report.sourceBefore?sourceHashes():null;report.changedSources=Object.keys(report.sourceBefore||{}).filter(file=>report.sourceBefore[file]!==report.sourceAfter[file]);}
    report.passed=report.mode==='live'&&complete&&report.apiBlockedPassed===true&&!report.error&&!report.apiBlockedError&&!report.forcedCleanup&&!report.cleanupFailed&&report.finalProcessCheck?.passed===true&&report.changedSources.length===0;
    if(report.mode==='live'){report.status=report.passed?'anonymous-production-localization-verified':'failed-or-partial';if(!report.passed)process.exitCode=1;}
    report.notCovered=['real Telegram login or account messages','manual same-code language selection provenance','all words/plurals/date formats','Free historical dictionaries or exact off semantics','whole-site offline availability'];report.finishedAt=new Date().toISOString();save();console.log(JSON.stringify({passed:report.passed,status:report.status,output,error:report.error||null,apiBlockedError:report.apiBlockedError||null}));
  }
}

if(process.versions.electron&&process.argv.includes('--production-probe-child'))productionBootstrap().catch(error=>{console.error(JSON.stringify(cleanError(error)));process.exitCode=1;});
else if(require.main===module)driver().catch(error=>{console.error(JSON.stringify(cleanError(error)));process.exitCode=1;});
