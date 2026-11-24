'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{spawn,spawnSync}=require('node:child_process');
const helper=require('../scripts/installer/manage.cjs');
const root=path.resolve(__dirname,'..'),key='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\FreeRebuildLocal';
const noop=()=>{},isolatedHooks={running:noop,links:noop,startup:noop};
const navigationFixture=JSON.stringify({version:1,baseStateSha256:'1'.repeat(64),selectedId:'public-fixture-account',currentPlatform:'whatsapp',currentByPlatform:{whatsapp:'public-fixture-account'}},null,2)+'\n';
const physicalPath=file=>fs.realpathSync.native(path.resolve(file));
const canonicalTempRoot=()=>physicalPath(os.tmpdir());
const samePhysicalPath=(left,right)=>path.win32.normalize(physicalPath(left)).toLowerCase()===path.win32.normalize(physicalPath(right)).toLowerCase();
function fixturePayload(directory,version,files={}){
  fs.mkdirSync(path.join(directory,'_installer'),{recursive:true});
  fs.writeFileSync(path.join(directory,'Free-Rebuild.exe'),'isolated non-executable fixture');
  fs.copyFileSync(path.join(root,'scripts','installer','manage.cjs'),path.join(directory,'_installer','manage.cjs'));
  for(const [local,value]of Object.entries(files)){const file=path.join(directory,local);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);}
  const manifest=helper.createManifest(directory,version),buffer=Buffer.from(JSON.stringify(manifest,null,2)+'\n');fs.writeFileSync(path.join(directory,helper.MANIFEST),buffer);return{manifest,hash:helper.sha256(buffer)};
}
function selfTest(){
  const base=path.join(root,'output','installer');fs.mkdirSync(base,{recursive:true});const run=fs.mkdtempSync(path.join(base,'self-test-'));
  const first=path.join(run,'v1'),second=path.join(run,'v2'),target=path.join(run,'installed'),old=fixturePayload(first,'0.1.0',{'src/retired.cjs':'old'}),next=fixturePayload(second,'0.1.1',{'src/current.cjs':'new'});
  for(const invalid of ['../data/state.json','data/state.json','src/../data/state.json','src/a:stream','src/NUL.txt','src/trailing.','src/a\\b','debug.log','evidence/original.exe'])assert.throws(()=>helper.relativeFile(invalid));
  const duplicate=structuredClone(next.manifest);duplicate.files.push({...duplicate.files[0],path:duplicate.files[0].path.toUpperCase()});assert.throws(()=>helper.parseManifest(Buffer.from(JSON.stringify(duplicate))),/重复/);
  assert.throws(()=>helper.parseManifest(fs.readFileSync(path.join(second,helper.MANIFEST)),'0'.repeat(64)),/校验失败/);
  fs.mkdirSync(path.join(target,'data','browser','Partitions'),{recursive:true});const marker=path.join(target,'data','browser','Partitions','public-login-marker');fs.writeFileSync(marker,'public fixture login');const navigationFile=path.join(target,'data','state.json.navigation.json');fs.writeFileSync(navigationFile,navigationFixture);const initialData=hashTree(path.join(target,'data'));assert.equal(initialData['state.json.navigation.json'],helper.sha256(navigationFixture));
  fs.mkdirSync(path.join(target,'notes'));fs.writeFileSync(path.join(target,'notes','unknown.txt'),'keep');
  helper.installPayload(first,target,'',old.hash,isolatedHooks);helper.checkFiles(target,old.manifest);assert.equal(fs.readFileSync(marker,'utf8'),'public fixture login');assert.deepEqual(hashTree(path.join(target,'data')),initialData);assert.equal(fs.readFileSync(navigationFile,'utf8'),navigationFixture);
  const collision=path.join(target,'src','current.cjs');fs.writeFileSync(collision,'unknown user file');assert.throws(()=>helper.installPayload(second,target,old.hash,next.hash,isolatedHooks),/未知文件/);assert.equal(fs.readFileSync(collision,'utf8'),'unknown user file');fs.unlinkSync(collision);
  const existing=path.join(target,'src','retired.cjs');fs.writeFileSync(existing,'user changed program');assert.throws(()=>helper.installPayload(second,target,old.hash,next.hash,isolatedHooks),/已更改/);assert.equal(fs.readFileSync(existing,'utf8'),'user changed program');fs.writeFileSync(existing,'old');
  const beforeFailure=hashTree(target);assert.throws(()=>helper.installPayload(second,target,old.hash,next.hash,{...isolatedHooks,afterMutation:index=>{if(index===2)throw Error('injected file write failure');}}),/已恢复/);assert.deepEqual(hashTree(target),beforeFailure);helper.checkFiles(target,old.manifest);
  assert.throws(()=>helper.installPayload(second,target,old.hash,next.hash,{...isolatedHooks,writePlan:()=>{throw Error('injected journal write failure');}}),/journal write failure/);assert.deepEqual(hashTree(target),beforeFailure);helper.checkFiles(target,old.manifest);
  const outside=path.join(run,'outside');fs.mkdirSync(outside);const linked=path.join(run,'linked');fs.symlinkSync(outside,linked,process.platform==='win32'?'junction':'dir');assert.throws(()=>helper.installPayload(second,linked,'',next.hash,isolatedHooks),/链接|junction/);assert.deepEqual(fs.readdirSync(outside),[]);
  helper.installPayload(second,target,old.hash,next.hash,isolatedHooks);helper.checkFiles(target,next.manifest);assert.equal(fs.existsSync(existing),false);assert.equal(fs.readFileSync(path.join(target,'notes','unknown.txt'),'utf8'),'keep');assert.equal(fs.readFileSync(marker,'utf8'),'public fixture login');assert.deepEqual(hashTree(path.join(target,'data')),initialData);assert.equal(fs.readFileSync(navigationFile,'utf8'),navigationFixture);
  helper.checkUninstall(target,next.hash,isolatedHooks);
  const beforeUninstallFailure=hashTree(target),uninstall=helper.beginUninstall(target,next.hash,{system:false,running:noop});
  fs.unlinkSync(path.join(target,'_installer','manage.cjs'));fs.unlinkSync(path.join(target,helper.MANIFEST));fs.unlinkSync(path.join(target,'Free-Rebuild.exe'));helper.rollbackTransaction(target,uninstall.transaction);assert.deepEqual(hashTree(target),beforeUninstallFailure);helper.finalizeTransaction(target,uninstall.transaction);
  const include=require('../scripts/package-installer.cjs').payloadInclude(second,next.manifest);assert.doesNotMatch(include,/RMDir\s+\/r/i);assert.doesNotMatch(include,/\$INSTDIR\\data\\/i);
  const report={passed:true,checks:['reject-traversal-data-ADS-reserved-paths-and-case-duplicates','manifest-hash-required','fresh-install-and-upgrade-hashes','injected-upgrade-write-failure-restores-all-program-hashes-and-remains-retryable','journal-write-failure-occurs-before-any-program-mutation','partial-uninstall-restores-runtime-helper-manifest-and-program-hashes','unknown-collision-and-modified-program-preserved','junction-rejected','stale-program-file-removed','data-and-unknown-files-preserved','uninstall-static-list-without-recursive-directory-removal'],run,navigationDataFixture:{path:navigationFile,sha256:initialData['state.json.navigation.json']}};fs.writeFileSync(path.join(run,'results.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));return report;
}
function ps(script,env={}){
  const executable=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),result=spawnSync(executable,['-NoLogo','-NoProfile','-NonInteractive','-Command','[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);'+script],{windowsHide:true,encoding:'utf8',timeout:20000,env:{...process.env,...env}});
  if(result.error||result.status!==0)throw Error('隔离安装验证的PowerShell步骤失败：'+(result.error?.message||result.stderr||result.status));return result.stdout.trim();
}
function registry(){return JSON.parse(ps("$ErrorActionPreference='Stop'; try { $p=Get-ItemProperty -LiteralPath '"+key+"'; @{exists=$true;location=$p.InstallLocation;version=$p.DisplayVersion;hash=$p.PayloadManifestSha256}|ConvertTo-Json -Compress } catch [System.Management.Automation.ItemNotFoundException] { @{exists=$false}|ConvertTo-Json -Compress }"));}
function execute(executable,args,extraEnv={}){
  const env={...process.env};for(const name of Object.keys(env))if(name.startsWith('FREE_REBUILD_')||['NODE_PATH','NODE_OPTIONS','ELECTRON_RUN_AS_NODE'].includes(name))delete env[name];
  // The combined Windows installer must extract two Electron distributions and back up the previous one.
  const timeout=fs.statSync(executable).size>200*1024*1024?600000:120000;
  Object.assign(env,extraEnv);const result=spawnSync(executable,args,{cwd:canonicalTempRoot(),env,windowsHide:true,windowsVerbatimArguments:true,timeout,stdio:'ignore'});if(result.error)throw result.error;return result.status;
}
function realRunSnapshot(){return helper.sha256(ps(String.raw`$ErrorActionPreference='Stop'; $key=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Run'); $values=@(); if($null -ne $key){ try { foreach($name in ($key.GetValueNames()|Sort-Object)){ $values+=[ordered]@{name=$name;kind=$key.GetValueKind($name).ToString();value=$key.GetValue($name,$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)} } } finally {$key.Dispose()} }; ConvertTo-Json -InputObject $values -Depth 8 -Compress`));}
function ownRegistrySnapshot(){return helper.sha256(ps(String.raw`$ErrorActionPreference='Stop'; $key=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Uninstall\FreeRebuildLocal'); if($null -eq $key){throw 'test installation registration missing'}; $values=@(); try { foreach($name in ($key.GetValueNames()|Sort-Object)){ $values+=[ordered]@{name=$name;kind=$key.GetValueKind($name).ToString();value=$key.GetValue($name,$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)} } } finally {$key.Dispose()}; ConvertTo-Json -InputObject $values -Depth 8 -Compress`));}
function protectedProcessSnapshot(){return JSON.parse(ps(String.raw`$ErrorActionPreference='Stop'; $process=Get-CimInstance Win32_Process -Filter 'ProcessId = 8624'; if($null -eq $process){ @{pid=8624;exists=$false}|ConvertTo-Json -Compress } else { @{pid=8624;exists=$true;name=$process.Name;path=$process.ExecutablePath;created=$process.CreationDate.ToUniversalTime().ToString('o')}|ConvertTo-Json -Compress }`));}
function shortcutSnapshot(brand='Flyme'){
  const values=JSON.parse(ps(String.raw`$ErrorActionPreference='Stop'; $shell=New-Object -ComObject WScript.Shell; $brand=$env:FREE_INSTALLER_TEST_SHORTCUT_BRAND; if($brand -notin @('Flyme','Free Rebuild')){throw 'unknown shortcut brand'}; $programs=Join-Path ([Environment]::GetFolderPath('Programs')) $brand; $items=@(@{role='desktop';path=(Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) ($brand+'.lnk'))},@{role='start';path=(Join-Path $programs ($brand+'.lnk'))},@{role='uninstall';path=(Join-Path $programs ('卸载 '+$brand+'.lnk'))}); $values=@(); foreach($item in $items){$exists=Test-Path -LiteralPath $item.path; $target=$null; if($exists){if(-not (Test-Path -LiteralPath $item.path -PathType Leaf)){throw 'shortcut path is not a file'}; $target=$shell.CreateShortcut($item.path).TargetPath}; $values+=[ordered]@{role=$item.role;path=$item.path;exists=$exists;target=$target}}; ConvertTo-Json -InputObject $values -Depth 4 -Compress`,{FREE_INSTALLER_TEST_SHORTCUT_BRAND:brand}));
  assert.equal(values.length,3);assert.deepEqual(values.map(value=>value.role),['desktop','start','uninstall']);
  for(const value of values){helper.noLinks(value.path);value.sha256=value.exists?helper.sha256(fs.readFileSync(value.path)):null;}return values;
}
function verifyInstalledShortcuts(target,brand='Flyme'){
  const values=shortcutSnapshot(brand);for(const value of values){assert.equal(value.exists,true,'安装快捷方式必须存在：'+value.role);assert.equal(samePhysicalPath(value.target,path.join(target,value.role==='uninstall'?'Uninstall.exe':'Free-Rebuild.exe')),true,'快捷方式TargetPath必须指向本测试安装：'+value.role);}return values;
}
function verifyRemovedShortcuts(){const values=shortcutSnapshot();for(const value of values)assert.equal(value.exists,false,'正常卸载必须移除自有快捷方式：'+value.role);return values;}
function cleanupConflictShortcut(fixture){
  if(!fs.existsSync(fixture.path))return;
  helper.noLinks(fixture.path);const beforeHash=helper.sha256(fs.readFileSync(fixture.path));if(fixture.sha256)assert.equal(beforeHash,fixture.sha256,'冲突夹具快捷方式归属已变化，保留不删除');
  const value=JSON.parse(ps(String.raw`$ErrorActionPreference='Stop'; $link=(New-Object -ComObject WScript.Shell).CreateShortcut($env:FREE_INSTALLER_CONFLICT_LINK); [ordered]@{target=$link.TargetPath;description=$link.Description}|ConvertTo-Json -Compress`,fixture.env));
  assert.equal(samePhysicalPath(value.target,fixture.env.FREE_INSTALLER_CONFLICT_TARGET),true,'冲突夹具物理目标归属已变化，保留不删除');assert.equal(value.description,fixture.env.FREE_INSTALLER_CONFLICT_DESCRIPTION,'冲突夹具nonce已变化，保留不删除');assert.equal(helper.sha256(fs.readFileSync(fixture.path)),beforeHash,'检查期间快捷方式发生变化，保留不删除');fs.unlinkSync(fixture.path);
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,message,timeout=25000){const deadline=Date.now()+timeout;while(Date.now()<deadline){if(await check())return;await wait(150);}throw Error(message);}
async function holdStylesFile(target,run){
  target=physicalPath(target);run=physicalPath(run);assert.equal(path.dirname(target),run);assert.equal(path.dirname(run),canonicalTempRoot());assert.match(path.basename(run),/^Free-Rebuild-installer-test-/);
  const file=path.join(target,'src','renderer','styles.css'),id=crypto.randomUUID(),ready=path.join(run,'lock-ready-'+id+'.json'),release=path.join(run,'lock-release-'+id),observed=path.join(run,'lock-observed-'+id+'.json'),errorFile=path.join(run,'lock-error-'+id+'.txt');
  assert.equal(fs.statSync(file).isFile(),true);helper.noLinks(file);
  const executable=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const script=String.raw`$ErrorActionPreference='Stop'; $stream=$null; try { $stream=[IO.File]::Open($env:FREE_INSTALLER_LOCK_FILE,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read); $encoding=New-Object Text.UTF8Encoding($false); $seen=@{exe=$false;helper=$false;manifest=$false}; [IO.File]::WriteAllText($env:FREE_INSTALLER_LOCK_OBSERVED,($seen|ConvertTo-Json -Compress),$encoding); [IO.File]::WriteAllText($env:FREE_INSTALLER_LOCK_READY,(@{pid=$PID;file=$env:FREE_INSTALLER_LOCK_FILE;nonce=$env:FREE_INSTALLER_LOCK_NONCE;share='Read'}|ConvertTo-Json -Compress),$encoding); $deadline=[DateTime]::UtcNow.AddMinutes(4); while(-not (Test-Path -LiteralPath $env:FREE_INSTALLER_LOCK_RELEASE)){ if([DateTime]::UtcNow -gt $deadline){throw 'isolated lock deadline exceeded'}; $changed=$false; foreach($entry in @(@('exe','Free-Rebuild.exe'),@('helper','_installer/manage.cjs'),@('manifest','install-manifest.json'))){ if(-not $seen[$entry[0]] -and -not (Test-Path -LiteralPath (Join-Path $env:FREE_INSTALLER_LOCK_TARGET $entry[1]))){$seen[$entry[0]]=$true;$changed=$true} }; if($changed){[IO.File]::WriteAllText($env:FREE_INSTALLER_LOCK_OBSERVED,($seen|ConvertTo-Json -Compress),$encoding)}; Start-Sleep -Milliseconds 25 }; exit 0 } catch { [IO.File]::WriteAllText($env:FREE_INSTALLER_LOCK_ERROR,$_.Exception.Message); exit 1 } finally {if($null -ne $stream){$stream.Dispose()}}`;
  const child=spawn(executable,['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,stdio:'ignore',env:{...process.env,FREE_INSTALLER_LOCK_TARGET:target,FREE_INSTALLER_LOCK_FILE:file,FREE_INSTALLER_LOCK_READY:ready,FREE_INSTALLER_LOCK_RELEASE:release,FREE_INSTALLER_LOCK_OBSERVED:observed,FREE_INSTALLER_LOCK_ERROR:errorFile,FREE_INSTALLER_LOCK_NONCE:id}});
  let exit=null,spawnError=null,releasing;
  child.once('error',error=>{spawnError=error;});child.once('exit',(code,signal)=>{exit={code,signal};});
  const releaseOwned=()=>releasing||(releasing=(async()=>{if(!exit&&!spawnError)fs.writeFileSync(release,id,{flag:'wx'});await until(()=>exit||spawnError,'自有文件锁进程未按释放信号退出；未对任何进程执行终止',12000);if(spawnError)throw spawnError;assert.equal(exit.code,0,fs.existsSync(errorFile)?fs.readFileSync(errorFile,'utf8'):'自有文件锁进程失败');})());
  try{
    await until(()=>{if(spawnError)throw spawnError;if(exit)throw Error(fs.existsSync(errorFile)?fs.readFileSync(errorFile,'utf8'):'自有文件锁在就绪前退出');if(!fs.existsSync(ready))return false;let value;try{value=JSON.parse(fs.readFileSync(ready,'utf8'));}catch{return false;}assert.equal(value.pid,child.pid);assert.equal(value.nonce,id);assert.equal(value.file,file);assert.equal(value.share,'Read');return true;},'自有文件锁未就绪',12000);
    let descriptor;try{descriptor=fs.openSync(file,'r+');}catch(error){assert.ok(['EACCES','EPERM','EBUSY'].includes(error.code),'预期Windows共享模式拒绝写入，实际为 '+error.code);return{pid:child.pid,file,observed,isActive:()=>!exit&&!spawnError,release:releaseOwned};}finally{if(descriptor!==undefined)fs.closeSync(descriptor);}
    throw Error('FileShare.Read未拒绝写入访问，不能使用此夹具验证删除失败');
  }catch(error){try{await releaseOwned();}catch(cleanup){error.message+='；'+cleanup.message;}throw error;}
}
function hashTree(directory,excluded=new Set()){
  const files={};function scan(current,local=''){for(const entry of fs.readdirSync(current,{withFileTypes:true})){const relative=local?local+'/'+entry.name:entry.name;if(excluded.has(relative))continue;const full=path.join(current,entry.name);assert.equal(entry.isSymbolicLink(),false);if(entry.isDirectory())scan(full,relative);else files[relative]=helper.sha256(fs.readFileSync(full));}}scan(directory);return files;
}
async function integration(installer,payload,{fixture=false,upgradeFrom=null,appUpdate=false}={}){
  assert.equal(process.platform,'win32','安装流程验证只支持Windows');installer=path.resolve(installer);payload=path.resolve(payload);
  helper.noLinks(installer);const installerSha256Before=helper.sha256(fs.readFileSync(installer));let installerSha256After=null;
  const startingRegistry=registry();if(startingRegistry.exists)throw Error('固定HKCU安装项已存在，拒绝覆盖真实或其他安装；请在干净的隔离Windows用户中验证');
  const shortcutsBefore=shortcutSnapshot(),legacyShortcutsBefore=shortcutSnapshot('Free Rebuild');if([...shortcutsBefore,...legacyShortcutsBefore].some(value=>value.exists))throw Error('已有同名用户快捷方式，已只读快照并停止；不会覆盖或删除其目标：'+shortcutsBefore.filter(value=>value.exists).map(value=>value.role+'='+value.target).join('；'));
  const protectedBefore=protectedProcessSnapshot();let protectedAfter=null,protectedIdentityUnchanged=null;
  const realRunBefore=realRunSnapshot(),testRoot='Software\\FreeRebuildInstallerTests\\'+crypto.randomUUID(),testRunSubkey=testRoot+'\\Run',installerEnv={FREE_INSTALLER_TEST_RUN_SUBKEY:testRunSubkey};
  const manifest=helper.readManifest(payload),manifestHash=helper.sha256(fs.readFileSync(path.join(payload,helper.MANIFEST)));helper.checkFiles(payload,manifest);
  let prior=null;
  if(upgradeFrom){
    const priorInstaller=path.resolve(upgradeFrom.installer),priorPayload=path.resolve(upgradeFrom.payload),priorManifest=helper.readManifest(priorPayload);
    assert.notEqual(priorManifest.version,manifest.version,'跨版本升级验证必须使用不同版本');
    helper.noLinks(priorInstaller);helper.checkFiles(priorPayload,priorManifest);
    const priorHash=helper.sha256(fs.readFileSync(priorInstaller)),sidecar=fs.readFileSync(priorInstaller+'.sha256','utf8').trim().split(/\s+/)[0];
    assert.equal(priorHash,sidecar,'旧安装器必须匹配随版哈希，不能使用被修改的夹具冒充');
    prior={shortcutBrand:path.basename(priorInstaller).startsWith('Flyme-')?'Flyme':'Free Rebuild',installer:priorInstaller,payload:priorPayload,manifest:priorManifest,manifestHash:helper.sha256(fs.readFileSync(path.join(priorPayload,helper.MANIFEST))),installerSha256:priorHash};
  }
  const run=fs.mkdtempSync(path.join(canonicalTempRoot(),'Free-Rebuild-installer-test-')),target=path.join(run,'installed'),profile=path.join(run,'isolated-profile'),checks=[];
  assert.ok(path.dirname(run)===canonicalTempRoot()&&path.basename(run).startsWith('Free-Rebuild-installer-test-'));
  const data=path.join(target,'data'),credential=path.join(data,'fixture-credential.dpapi'),navigationFile=path.join(data,'state.json.navigation.json');fs.mkdirSync(path.join(data,'browser','Partitions'),{recursive:true});fs.writeFileSync(path.join(data,'browser','Partitions','public-login-marker'),'public isolated login fixture');fs.writeFileSync(navigationFile,navigationFixture);
  const signalFixture=path.join(data,'signal',helper.sha256('public installer fixture'),'public-login-marker');
  fs.mkdirSync(path.dirname(signalFixture),{recursive:true});fs.writeFileSync(signalFixture,'public isolated Signal profile marker');
  const env={FREE_INSTALLER_TEST_CREDENTIAL:credential};ps(String.raw`$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $plain=[Text.Encoding]::UTF8.GetBytes('public isolated credential fixture'); [IO.File]::WriteAllBytes($env:FREE_INSTALLER_TEST_CREDENTIAL,[Security.Cryptography.ProtectedData]::Protect($plain,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)); 'ok'`,env);
  const initialData=hashTree(data),unknown={'notes/keep.txt':'public note','src/user-note.txt':'public user file'};let appUpdateEvidence=null;let app,fileLock,conflictFixture,legacyConflictFixture,unknownCreated=false,passed=false,failure='',lockEvidence=null,shortcutConflictEvidence=null,realRunAfter=null,realRunUnchanged=null,startupFixtureRetained=false,startupFixtureRetentionReason='',legacyForeignShortcutEvidence=null,brandMigrationRollbackEvidence=null;
  const recordPass=(...names)=>{for(const name of names){checks[checks.length]=name;console.log('PASS: '+name);}};
  const ownStartup='FreeRebuildLocal-'+helper.sha256(path.win32.normalize(path.join(target,'Free-Rebuild.exe')).toLowerCase()).slice(0,24),unrelatedStartup='FreeRebuildInstallerFixture-'+crypto.randomUUID();
  const startupEnv={FREE_INSTALLER_TEST_TARGET:target,FREE_INSTALLER_TEST_OWN:ownStartup,FREE_INSTALLER_TEST_UNRELATED:unrelatedStartup,FREE_INSTALLER_TEST_RUN_SUBKEY:testRunSubkey,FREE_INSTALLER_TEST_ROOT:testRoot};
  function unchangedData(){assert.deepEqual(hashTree(data),initialData);assert.equal(initialData['state.json.navigation.json'],helper.sha256(navigationFixture));assert.equal(fs.readFileSync(navigationFile,'utf8'),navigationFixture);assert.equal(ps(String.raw`$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $bytes=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($env:FREE_INSTALLER_TEST_CREDENTIAL),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Text.Encoding]::UTF8.GetString($bytes)`,env),'public isolated credential fixture');if(legacyConflictFixture)assert.equal(helper.sha256(fs.readFileSync(legacyConflictFixture.path)),legacyConflictFixture.sha256,'其他目标的旧品牌快捷方式必须保留原字节');}
  async function waitForUninstallCompletion(message){console.log('WAIT: default uninstall worker completion, bounded to 120 seconds');await until(()=>!registry().exists&&!fs.existsSync(path.join(target,'Uninstall.exe')),message,120000);}
  function verifyPayload(expectedManifest=manifest,expectedManifestHash=manifestHash,brand='Flyme'){
    helper.checkFiles(target,expectedManifest);assert.equal(helper.sha256(fs.readFileSync(path.join(target,helper.MANIFEST))),expectedManifestHash);assert.equal(fs.existsSync(path.join(target,'Uninstall.exe')),true);
    const actual=hashTree(target,new Set(['data'])),expected=Object.fromEntries(expectedManifest.files.map(file=>[file.path,file.sha256]));expected[helper.MANIFEST]=expectedManifestHash;expected['Uninstall.exe']=actual['Uninstall.exe'];
    for(const [local,value]of Object.entries(unknown)){const exists=fs.existsSync(path.join(target,...local.split('/')));if(unknownCreated)assert.equal(exists,true,'未知用户文件必须保留：'+local);if(exists)expected[local]=helper.sha256(value);}
    assert.deepEqual(actual,expected);const installed=registry();assert.equal(installed.location.toLowerCase(),target.toLowerCase());assert.equal(installed.hash,expectedManifestHash);assert.equal(installed.version,expectedManifest.version);verifyInstalledShortcuts(target,brand);unchangedData();
  }
  try{
    const otherTarget=path.join(run,'other-public-target.exe'),conflictPath=shortcutsBefore.find(value=>value.role==='desktop').path,nonce=crypto.randomUUID();fs.writeFileSync(otherTarget,'Public isolated shortcut target fixture; never executed.');
    conflictFixture={path:conflictPath,sha256:null,env:{FREE_INSTALLER_CONFLICT_LINK:conflictPath,FREE_INSTALLER_CONFLICT_TARGET:otherTarget,FREE_INSTALLER_CONFLICT_DESCRIPTION:'Free Rebuild isolated shortcut conflict fixture '+nonce}};
    ps(String.raw`$ErrorActionPreference='Stop'; $expected=Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Flyme.lnk'; if(-not [string]::Equals($expected,$env:FREE_INSTALLER_CONFLICT_LINK,[StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $expected)){throw 'shortcut path already owned'}; $link=(New-Object -ComObject WScript.Shell).CreateShortcut($expected); $link.TargetPath=$env:FREE_INSTALLER_CONFLICT_TARGET; $link.Description=$env:FREE_INSTALLER_CONFLICT_DESCRIPTION; $link.Save(); 'created'`,conflictFixture.env);
    const conflictBefore=shortcutSnapshot(),ownedConflict=conflictBefore.find(value=>value.role==='desktop');assert.equal(samePhysicalPath(ownedConflict.target,otherTarget),true);conflictFixture.sha256=ownedConflict.sha256;
    const beforeConflictTarget=hashTree(target),beforeConflictRegistry=registry(),conflictExitCode=execute(installer,['/S','/D='+target],installerEnv);assert.ok(Number.isInteger(conflictExitCode)&&conflictExitCode!==0,'同名冲突快捷方式必须使安装失败');
    assert.deepEqual(shortcutSnapshot(),conflictBefore,'拒绝安装后全部快捷方式TargetPath及bytes必须保持原样');assert.deepEqual(hashTree(target),beforeConflictTarget);assert.deepEqual(registry(),beforeConflictRegistry);unchangedData();
    shortcutConflictEvidence={exitCode:conflictExitCode,path:conflictPath,target:otherTarget,sha256:ownedConflict.sha256,allShortcutBytesAndTargetsUnchanged:true};cleanupConflictShortcut(conflictFixture);conflictFixture=null;assert.deepEqual(shortcutSnapshot(),shortcutsBefore);recordPass('real-shortcut-conflict-rejects-install-without-changing-links-target-bytes-registration-or-data');
    const legacyPath=legacyShortcutsBefore.find(value=>value.role==='desktop').path,legacyNonce=crypto.randomUUID();
    legacyConflictFixture={path:legacyPath,sha256:null,env:{FREE_INSTALLER_CONFLICT_LINK:legacyPath,FREE_INSTALLER_CONFLICT_TARGET:otherTarget,FREE_INSTALLER_CONFLICT_DESCRIPTION:'Flyme public legacy foreign shortcut fixture '+legacyNonce}};
    ps(String.raw`$ErrorActionPreference='Stop'; $expected=Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Free Rebuild.lnk'; if(-not [string]::Equals($expected,$env:FREE_INSTALLER_CONFLICT_LINK,[StringComparison]::OrdinalIgnoreCase) -or (Test-Path -LiteralPath $expected)){throw 'legacy shortcut path already owned'}; $link=(New-Object -ComObject WScript.Shell).CreateShortcut($expected); $link.TargetPath=$env:FREE_INSTALLER_CONFLICT_TARGET; $link.Description=$env:FREE_INSTALLER_CONFLICT_DESCRIPTION; $link.Save(); 'created'`,legacyConflictFixture.env);
    legacyConflictFixture.sha256=helper.sha256(fs.readFileSync(legacyPath));
    assert.equal(execute(installer,['/S','/D='+target],installerEnv),0);verifyPayload();recordPass('per-user-install-and-complete-payload-hashes');
    for(const [local,value]of Object.entries(unknown)){const full=path.join(target,...local.split('/'));fs.mkdirSync(path.dirname(full),{recursive:true});fs.writeFileSync(full,value);}
    unknownCreated=true;
    ps(String.raw`$ErrorActionPreference='Stop'; if($env:FREE_INSTALLER_TEST_RUN_SUBKEY -notmatch '^Software\\FreeRebuildInstallerTests\\[0-9a-f-]{36}\\Run$'){throw 'fixture path invalid'}; $key=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($env:FREE_INSTALLER_TEST_RUN_SUBKEY); try { $key.SetValue($env:FREE_INSTALLER_TEST_OWN,('"'+(Join-Path $env:FREE_INSTALLER_TEST_TARGET 'Free-Rebuild.exe')+'"'),[Microsoft.Win32.RegistryValueKind]::String); $key.SetValue($env:FREE_INSTALLER_TEST_UNRELATED,'public unrelated fixture',[Microsoft.Win32.RegistryValueKind]::String) } finally {$key.Dispose()}`,startupEnv);
    if(!fixture){
      const order=manifest.files.map(entry=>entry.path),lockedIndex=order.indexOf('src/renderer/styles.css');assert.ok(lockedIndex>=0,'真实payload必须包含待锁定样式文件');
      for(const critical of ['Free-Rebuild.exe','_installer/manage.cjs'])assert.ok(order.indexOf(critical)>=0&&order.indexOf(critical)<lockedIndex,critical+'必须在锁定文件之前删除，才能验证真实恢复路径');
      const beforeLockedUninstall=hashTree(target,new Set(['data'])),beforeRegistry=registry(),beforeRegistryHash=ownRegistrySnapshot(),beforeLockedShortcuts=verifyInstalledShortcuts(target),criticalPaths=['Free-Rebuild.exe','_installer/manage.cjs',helper.MANIFEST,'Uninstall.exe'];
      fileLock=await holdStylesFile(target,run);assert.equal(fileLock.isActive(),true);
      // _?= keeps the actual worker in this process, so its nonzero result is observable.
      // The locked styles file appears before Uninstall.exe, avoiding self-delete as the fault trigger.
      const uninstallExitCode=execute(path.join(target,'Uninstall.exe'),['/S','_?='+target],installerEnv);assert.ok(Number.isInteger(uninstallExitCode)&&uninstallExitCode!==0,'锁定文件时真实卸载worker必须返回非0');assert.equal(fileLock.isActive(),true,'锁应持续覆盖整个失败卸载与回滚');
      let observed;
      await until(()=>{try{observed=JSON.parse(fs.readFileSync(fileLock.observed,'utf8'));return observed.exe===true&&observed.helper===true;}catch{return false;}},'未观察到exe和helper实际删除，不能宣称验证了恢复',4000);
      verifyPayload();assert.deepEqual(hashTree(target,new Set(['data'])),beforeLockedUninstall);assert.deepEqual(registry(),beforeRegistry);assert.deepEqual(shortcutSnapshot(),beforeLockedShortcuts,'失败卸载回滚后快捷方式TargetPath及bytes必须恢复');const afterRegistryHash=ownRegistrySnapshot();assert.equal(afterRegistryHash,beforeRegistryHash);
      const criticalHashes=Object.fromEntries(criticalPaths.map(local=>{const after=helper.sha256(fs.readFileSync(path.join(target,...local.split('/'))));assert.equal(after,beforeLockedUninstall[local],local+'必须在失败卸载后完整恢复或保留');return[local,after];}));
      lockEvidence={file:fileLock.file,lockerPid:fileLock.pid,share:'Read',writeOpenDenied:true,uninstallExitCode,observedMissing:observed,registrySha256:afterRegistryHash,criticalHashes,manifestDeletionPosition:'after-locked-file; verified-retained-hash'};
      await fileLock.release();fileLock=null;recordPass('real-NSIS-locked-file-uninstall-fails-restores-deleted-exe-helper-complete-payload-registration-unknown-files-and-DPAPI');
      let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
      const launchEnv={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const name of Object.keys(launchEnv))if(['NODE_PATH','NODE_OPTIONS','ELECTRON_RUN_AS_NODE','FREE_REBUILD_TEST_STATUS','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'].includes(name))delete launchEnv[name];
      app=await pw._electron.launch({executablePath:path.join(target,'Free-Rebuild.exe'),cwd:run,env:launchEnv,timeout:30000});const page=await app.firstWindow();await page.getByTestId('platform-custom').waitFor({timeout:15000});
      const snapshot=hashTree(target,new Set(['data']));assert.notEqual(execute(installer,['/S','/D='+target],installerEnv),0,'运行目标应用时安装器必须拒绝覆盖');assert.deepEqual(hashTree(target,new Set(['data'])),snapshot);recordPass('tree-outside-repository-app-starts-and-running-target-blocks-upgrade');await app.close();app=null;
    }
    assert.equal(execute(installer,['/S','/D='+target],installerEnv),0);verifyPayload();recordPass('same-path-upgrade-preserves-data-login-marker-DPAPI-and-unknown-files');
    assert.equal(execute(path.join(target,'Uninstall.exe'),['/S'],installerEnv),0);await waitForUninstallCompletion('默认卸载worker未在120秒内完成');verifyRemovedShortcuts();unchangedData();
    const remaining=hashTree(target,new Set(['data']));assert.deepEqual(remaining,Object.fromEntries(Object.entries(unknown).map(([name,value])=>[name,helper.sha256(value)])));
    assert.equal(ps(String.raw`$key=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($env:FREE_INSTALLER_TEST_RUN_SUBKEY); try { if($null -ne $key.GetValue($env:FREE_INSTALLER_TEST_OWN,$null)){throw 'own startup retained'}; if($key.GetValue($env:FREE_INSTALLER_TEST_UNRELATED,$null) -ne 'public unrelated fixture'){throw 'unrelated startup changed'} } finally {$key.Dispose()}; 'ok'`,startupEnv),'ok');recordPass('uninstall-removes-only-owned-program-registry-shortcuts-and-isolated-startup-and-retains-data');
    assert.equal(execute(installer,['/S','/D='+target],installerEnv),0);verifyPayload();recordPass('reinstall-keeps-existing-user-data-and-decryptable-DPAPI');assert.equal(execute(path.join(target,'Uninstall.exe'),['/S'],installerEnv),0);await waitForUninstallCompletion('重装后的默认卸载worker未在120秒内完成');verifyRemovedShortcuts();unchangedData();recordPass('all-three-shortcuts-target-correct-after-install-upgrade-reinstall-and-absent-after-uninstall');
    unchangedData();legacyForeignShortcutEvidence={path:legacyConflictFixture.path,sha256:legacyConflictFixture.sha256,target:legacyConflictFixture.env.FREE_INSTALLER_CONFLICT_TARGET};cleanupConflictShortcut(legacyConflictFixture);legacyConflictFixture=null;assert.deepEqual(shortcutSnapshot('Free Rebuild'),legacyShortcutsBefore);recordPass('foreign-legacy-shortcut-keeps-bytes-and-target-through-install-upgrade-failed-and-successful-uninstall-reinstall');
    if(prior){
      // Keep the new version's fresh-install coverage above; run the actual
      // older installer only after its normal lifecycle has fully uninstalled.
      assert.equal(execute(prior.installer,['/S','/D='+target],installerEnv),0);verifyPayload(prior.manifest,prior.manifestHash,prior.shortcutBrand);const legacyOwnedBefore=shortcutSnapshot(prior.shortcutBrand);assert.ok(legacyOwnedBefore.every(value=>value.exists),'旧版快捷方式必须真实存在');
      if(prior.shortcutBrand!=='Flyme'){
        const programBefore=hashTree(target,new Set(['data'])),registryBefore=registry(),registryHashBefore=ownRegistrySnapshot(),previousRunFixture=process.env.FREE_INSTALLER_TEST_RUN_SUBKEY;
        let removedBeforeFailure=false,failedFile='',migrationFailure=null;
        // The helper maps this validated UUID-only test key to its PowerShell
        // FREE_REBUILD_INSTALL_RUN_SUBKEY. Never let this direct call use Run.
        process.env.FREE_INSTALLER_TEST_RUN_SUBKEY=testRunSubkey;
        try{
          try{helper.installPayload(payload,target,prior.manifestHash,manifestHash,{system:true,afterMutation(index,local){
            assert.equal(index,1);failedFile=local;removedBeforeFailure=shortcutSnapshot(prior.shortcutBrand).every(value=>!value.exists);assert.equal(removedBeforeFailure,true,'必须在旧品牌自有链接确已移除后注入失败');throw Error('injected failure after legacy shortcut migration');
          }});}catch(error){migrationFailure=error;}
        }finally{if(previousRunFixture===undefined)delete process.env.FREE_INSTALLER_TEST_RUN_SUBKEY;else process.env.FREE_INSTALLER_TEST_RUN_SUBKEY=previousRunFixture;}
        brandMigrationRollbackEvidence={failedFile,removedBeforeFailure,failureMessage:migrationFailure?.message||'',failureStack:migrationFailure?.stack||'',runFixtureSubkey:testRunSubkey};
        assert.ok(migrationFailure,'必须实际触发注入失败');assert.match(migrationFailure.message,/injected failure after legacy shortcut migration/);assert.match(migrationFailure.message,/；程序文件和安装登记已恢复，可关闭占用后重试$/,'追加回滚失败不能因包含injected字样被误认成恢复成功');assert.doesNotMatch(migrationFailure.message,/未能完整恢复|事务备份已保留|回滚时/);
        const programAfter=hashTree(target,new Set(['data'])),registryHashAfter=ownRegistrySnapshot(),linksAfter=shortcutSnapshot(prior.shortcutBrand);
        assert.deepEqual(programAfter,programBefore);assert.deepEqual(registry(),registryBefore);assert.equal(registryHashAfter,registryHashBefore);assert.deepEqual(linksAfter,legacyOwnedBefore);assert.ok(shortcutSnapshot().every(value=>!value.exists));unchangedData();helper.checkFiles(target,prior.manifest);
        Object.assign(brandMigrationRollbackEvidence,{programBeforeSha256:helper.sha256(JSON.stringify(programBefore)),programAfterSha256:helper.sha256(JSON.stringify(programAfter)),registryBeforeSha256:registryHashBefore,registryAfterSha256:registryHashAfter,linksBefore:legacyOwnedBefore,linksAfter});
        recordPass('failed-brand-migration-restores-old-program-manifest-uninstaller-three-legacy-shortcut-bytes-registration-data-and-DPAPI');
      }
      if(appUpdate){appUpdateEvidence=await require('./app-update-installed.cjs').upgradeThroughUpdater({target,profile,run,installer,oldVersion:prior.manifest.version,version:manifest.version,installerEnv});recordPass('production-updater-download-validates-waits-installs-and-restarts-real-new-app');}
      else assert.equal(execute(installer,['/S','/D='+target],installerEnv),0);
      verifyPayload();if(prior.shortcutBrand!=='Flyme')assert.ok(shortcutSnapshot(prior.shortcutBrand).every(value=>!value.exists),'旧品牌自有快捷方式升级后应迁移');
      assert.equal(execute(path.join(target,'Uninstall.exe'),['/S'],installerEnv),0);await waitForUninstallCompletion('跨版本升级后的卸载worker未完成');verifyRemovedShortcuts();unchangedData();
      assert.deepEqual(hashTree(target,new Set(['data'])),Object.fromEntries(Object.entries(unknown).map(([name,value])=>[name,helper.sha256(value)])));
      recordPass('actual-version-'+prior.manifest.version+'-to-'+manifest.version+'-upgrade-keeps-data-DPAPI-unknown-files-and-replaces-complete-payload');
    }
    passed=true;
  }catch(error){failure=error.stack;throw error;}
  finally{
    const cleanupErrors=[];
    if(fileLock)try{await fileLock.release();}catch(error){cleanupErrors.push('自有锁释放失败：'+error.message);}
    if(app)try{await app.close();}catch(error){cleanupErrors.push('自有测试应用退出失败：'+error.message);}
    if(conflictFixture)try{cleanupConflictShortcut(conflictFixture);}catch(error){cleanupErrors.push('自有冲突快捷方式清理失败，未知归属文件已保留：'+error.message);}
    if(legacyConflictFixture)try{cleanupConflictShortcut(legacyConflictFixture);}catch(error){cleanupErrors.push('自有旧品牌冲突夹具清理失败，未知归属文件已保留：'+error.message);}
    // A failed asynchronous uninstall may still need this UUID subtree. Keep its evidence until the owned worker finishes.
    try{
      const current=registry(),sameOwner=current.exists&&typeof current.location==='string'&&path.win32.normalize(current.location).toLowerCase()===path.win32.normalize(target).toLowerCase();
      if(!passed&&sameOwner){startupFixtureRetained=true;startupFixtureRetentionReason='当前自有安装登记仍指向本fixture，保留专属启动项夹具供异步worker及后验核对';}
      else ps(String.raw`$ErrorActionPreference='Stop'; if($env:FREE_INSTALLER_TEST_ROOT -notmatch '^Software\\FreeRebuildInstallerTests\\[0-9a-f-]{36}$'){throw 'fixture root invalid'}; [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($env:FREE_INSTALLER_TEST_ROOT,$false); 'ok'`,startupEnv);
    }catch(error){startupFixtureRetained=true;startupFixtureRetentionReason='无法安全确认夹具清理条件';cleanupErrors.push('专属注册表夹具已保留：'+error.message);}
    try{realRunAfter=realRunSnapshot();realRunUnchanged=realRunAfter===realRunBefore;assert.equal(realRunUnchanged,true,'真实Windows Run键只读前后hash必须一致');recordPass('real-Windows-Run-key-read-only-and-unchanged');}catch(error){realRunUnchanged=false;cleanupErrors.push('真实Run只读核对失败：'+error.message);}
    try{protectedAfter=protectedProcessSnapshot();if(protectedBefore.exists)assert.deepEqual(protectedAfter,protectedBefore,'保护PID8624的身份必须保持不变');protectedIdentityUnchanged=true;}catch(error){protectedIdentityUnchanged=false;cleanupErrors.push('真实进程保护核对失败：'+error.message);}
    try{installerSha256After=helper.sha256(fs.readFileSync(installer));assert.equal(installerSha256After,installerSha256Before,'被测安装EXE在整个实际流程前后必须保持相同哈希');}catch(error){cleanupErrors.push('被测安装器身份变化：'+error.message);}
    if(cleanupErrors.length){passed=false;failure=[failure,...cleanupErrors].filter(Boolean).join('\n');}
    const report={passed,fixture,appUpdateEvidence,installer,installerSha256Before,installerSha256After,payload,target,run,checks,error:failure,upgradeFrom:prior?{version:prior.manifest.version,installer:prior.installer,installerSha256:prior.installerSha256,manifestSha256:prior.manifestHash}:null,shortcutsBefore,legacyShortcutsBefore,legacyForeignShortcutEvidence,brandMigrationRollbackEvidence,shortcutConflictEvidence,lockEvidence,metadataFailureInjected:false,protectedProcess:{before:protectedBefore,after:protectedAfter,identityUnchanged:protectedIdentityUnchanged},manifestSha256:manifestHash,navigationDataFixture:{path:navigationFile,sha256:initialData['state.json.navigation.json']},realRunReadOnly:true,realRun:{beforeSha256:realRunBefore,afterSha256:realRunAfter,unchanged:realRunUnchanged},startupFixtureRoot:testRoot,startupFixtureSubkey:testRunSubkey,startupFixtureRetained,startupFixtureRetentionReason,realDataTouched:false,realInstanceTerminated:false,originalExecuted:false};const reports=path.join(root,'output','installer');fs.mkdirSync(reports,{recursive:true});const file=path.join(reports,'installer-results-'+path.basename(run)+'.json');fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({...report,report:file},null,2));
    if(cleanupErrors.length)throw Error(failure);
  }
}
if(require.main===module){const args=process.argv.slice(2),upgradeIndex=args.indexOf('--upgrade-from');if(args[0]==='--self-test')selfTest();else if(args.length>=2)integration(args[0],args[1],{fixture:args.includes('--fixture'),appUpdate:args.includes('--app-update'),upgradeFrom:upgradeIndex<0?null:{installer:args[upgradeIndex+1],payload:args[upgradeIndex+2]}}).catch(error=>{console.error(error.stack);process.exitCode=1;});else{console.error('用法：node tests/installer.cjs --self-test，或 node tests/installer.cjs <安装EXE> <payload目录> [--fixture] [--upgrade-from <旧安装EXE> <旧payload目录>]');process.exitCode=1;}}
module.exports={selfTest,integration};
