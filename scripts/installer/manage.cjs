'use strict';
// Executed by the bundled Electron in Node mode. Never loads application state.
// Electron treats .asar as a virtual directory. Install, verify and roll back
// the physical archive as one file, exactly as the build-time Node process did.
const fs=process.versions.electron?require('original-fs'):require('node:fs');
const path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const PRODUCT='free-rebuild-local',MANIFEST='install-manifest.json';
const UNINSTALL_REGISTRY='Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\FreeRebuildLocal';
const ROOT_FILES=new Set(['Free-Rebuild.exe','README.md','启动.bat','chrome_100_percent.pak','chrome_200_percent.pak','d3dcompiler_47.dll','dxcompiler.dll','dxil.dll','ffmpeg.dll','icudtl.dat','LICENSE','LICENSES.chromium.html','resources.pak','snapshot_blob.bin','v8_context_snapshot.bin','version','vk_swiftshader_icd.json','vk_swiftshader.dll','vulkan-1.dll'].map(value=>value.toLowerCase()));
const ROOT_DIRECTORIES=new Set(['src','resources','node_modules','docs','locales','_installer']);
const sha256=value=>crypto.createHash('sha256').update(value).digest('hex');
function relativeFile(value){
  if(typeof value!=='string'||!value||value.length>700||value.includes('\\')||/[\x00-\x1f<>:"|?*]/.test(value)||path.posix.isAbsolute(value))throw Error('安装清单包含非法路径');
  const parts=value.split('/');
  if(parts.some(part=>!part||part==='.'||part==='..'||/[. ]$/.test(part)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)))throw Error('安装清单包含危险路径');
  if(parts.length===1?!ROOT_FILES.has(parts[0].toLowerCase()):!ROOT_DIRECTORIES.has(parts[0].toLowerCase()))throw Error('安装清单包含非程序路径：'+value);
  if(parts.some(part=>part.toLowerCase()==='.env'))throw Error('安装清单不能包含环境密钥文件');
  return value;
}
function noLinks(file){
  let current=path.resolve(file);
  while(true){
    if(fs.existsSync(current)&&fs.lstatSync(current).isSymbolicLink())throw Error('安装路径不能包含符号链接或junction：'+current);
    const parent=path.dirname(current);if(parent===current)break;current=parent;
  }
}
function below(root,relative){
  relativeFile(relative);const target=path.resolve(root,...relative.split('/')),local=path.relative(root,target);
  if(!local||local==='..'||local.startsWith('..'+path.sep)||path.isAbsolute(local))throw Error('安装路径越界');
  noLinks(target);return target;
}
function parseManifest(buffer,expectedHash){
  if(buffer.length>10*1024*1024)throw Error('安装清单过大');
  if(expectedHash&&(!/^[a-f0-9]{64}$/.test(expectedHash)||sha256(buffer)!==expectedHash))throw Error('已安装清单校验失败，未改动程序和用户数据');
  let value;try{value=JSON.parse(buffer.toString('utf8'));}catch{throw Error('安装清单不是有效JSON');}
  if(value?.product!==PRODUCT||value.schema!==1||typeof value.version!=='string'||!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(value.version)||!Array.isArray(value.files)||!value.files.length||value.files.length>30000)throw Error('安装清单身份或结构无效');
  const seen=new Set();
  for(const entry of value.files){
    if(!entry||typeof entry!=='object'||!Number.isSafeInteger(entry.size)||entry.size<0||typeof entry.sha256!=='string'||!/^[a-f0-9]{64}$/.test(entry.sha256))throw Error('安装清单文件记录无效');
    const local=relativeFile(entry.path).toLowerCase();if(seen.has(local))throw Error('安装清单存在重复路径');seen.add(local);
  }
  if(!seen.has('free-rebuild.exe')||!seen.has('_installer/manage.cjs'))throw Error('安装清单缺少程序或卸载辅助入口');
  return value;
}
function readManifest(root,expectedHash){
  noLinks(path.join(root,MANIFEST));return parseManifest(fs.readFileSync(path.join(root,MANIFEST)),expectedHash);
}
function scan(root){
  noLinks(root);const files=[];
  function visit(directory,local=''){
    for(const item of fs.readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
      const relative=local?local+'/'+item.name:item.name,full=path.join(directory,item.name);
      if(item.isSymbolicLink())throw Error('程序payload不能包含链接：'+relative);
      if(item.isDirectory())visit(full,relative);
      else if(item.isFile()){relativeFile(relative);files.push({path:relative,size:fs.statSync(full).size,sha256:sha256(fs.readFileSync(full))});}
      else throw Error('程序payload存在非普通文件：'+relative);
    }
  }
  visit(root);return files;
}
function createManifest(root,version){return{schema:1,product:PRODUCT,version,files:scan(root)};}
function checkFiles(root,manifest,{missingAllowed=false}={}){
  for(const entry of manifest.files){
    const full=below(root,entry.path);
    if(!fs.existsSync(full)){if(missingAllowed)continue;throw Error('程序文件缺失：'+entry.path);}
    if(!fs.statSync(full).isFile()||fs.statSync(full).size!==entry.size||sha256(fs.readFileSync(full))!==entry.sha256)throw Error('程序文件已更改，保留该文件并停止：'+entry.path);
  }
}
function powershell(script,target,extra={},timeout=20000){
  const executable=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const testRun=process.env.FREE_INSTALLER_TEST_RUN_SUBKEY;
  if(testRun&&!/^Software\\FreeRebuildInstallerTests\\[0-9a-f-]{36}\\Run$/i.test(testRun))throw Error('测试自启注册表路径不在专属隔离范围');
  const result=spawnSync(executable,['-NoLogo','-NoProfile','-NonInteractive','-Command','[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);'+script],{windowsHide:true,encoding:'utf8',timeout,env:{...process.env,FREE_REBUILD_INSTALL_TARGET:path.resolve(target),FREE_REBUILD_INSTALL_HELPER_PID:String(process.pid),FREE_REBUILD_INSTALL_RUN_SUBKEY:testRun||'Software\\Microsoft\\Windows\\CurrentVersion\\Run',...extra}});
  if(result.error)throw Error('Windows安装检查无法执行：'+result.error.message);
  return result;
}
function checkRunning(target,waitMs=0){
  const result=powershell(String.raw`$ErrorActionPreference='Stop'; try {
    $paths=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach($file in 'Free-Rebuild.exe','resources\signal\client\Signal.exe','resources\signal\SignalWindowHost.exe'){
      [void]$paths.Add([IO.Path]::GetFullPath((Join-Path $env:FREE_REBUILD_INSTALL_TARGET $file)))
    }
    $timer=[Diagnostics.Stopwatch]::StartNew()
    while($true){
      $found=@(Get-CimInstance Win32_Process -Filter "Name='Free-Rebuild.exe' OR Name='Signal.exe' OR Name='SignalWindowHost.exe'" | Where-Object {
        $_.ProcessId -ne [int]$env:FREE_REBUILD_INSTALL_HELPER_PID -and $paths.Contains($_.ExecutablePath)
      })
      if(-not $found.Count){exit 0}
      if($timer.ElapsedMilliseconds -ge [int]$env:FREE_REBUILD_INSTALL_EXIT_WAIT){exit 23}
      Start-Sleep -Milliseconds 750
    }
  } catch {exit 24}`,target,{FREE_REBUILD_INSTALL_EXIT_WAIT:String(waitMs)},waitMs+20000);
  if(result.status===23)throw Object.assign(Error('此安装目录的 Flyme 仍在运行，请正常退出窗口及托盘后重试；安装器不会强制关闭程序'),{exitCode:waitMs?23:1});
  if(result.status!==0)throw Error('无法确认此安装目录的程序是否已退出，未改动文件');
}
function clearStartup(target){
  const executable=path.join(path.resolve(target),'Free-Rebuild.exe'),name='FreeRebuildLocal-'+sha256(path.win32.normalize(executable).toLowerCase()).slice(0,24);
  const result=powershell(String.raw`$ErrorActionPreference='Stop'; try { $key=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($env:FREE_REBUILD_INSTALL_RUN_SUBKEY,$true); if($null -ne $key){ try { $value=$key.GetValue($env:FREE_REBUILD_INSTALL_STARTUP_NAME,$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames); $exe=Join-Path $env:FREE_REBUILD_INSTALL_TARGET 'Free-Rebuild.exe'; if(($value -is [string]) -and ([string]::Equals($value.Trim(),$exe,[StringComparison]::OrdinalIgnoreCase) -or [string]::Equals($value.Trim(),('"'+$exe+'"'),[StringComparison]::OrdinalIgnoreCase))){ $key.DeleteValue($env:FREE_REBUILD_INSTALL_STARTUP_NAME,$false) } } finally { $key.Dispose() } }; exit 0 } catch { exit 25 }`,target,{FREE_REBUILD_INSTALL_STARTUP_NAME:name});
  if(result.status!==0)throw Error('无法清理此安装路径的自有登录自启项，卸载已停止');
}
function shortcuts(target,{remove=false,legacyOnly=false}={}){
  const result=powershell(String.raw`$ErrorActionPreference='Stop'; try { $shell=New-Object -ComObject WScript.Shell; foreach($brand in @('Flyme','Free Rebuild')){ $legacy=$brand -eq 'Free Rebuild'; if($env:FREE_REBUILD_INSTALL_LEGACY_SHORTCUTS_ONLY -eq '1' -and -not $legacy){continue}; $programs=Join-Path ([Environment]::GetFolderPath('Programs')) $brand; $items=@(@((Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) ($brand+'.lnk')),'Free-Rebuild.exe'),@((Join-Path $programs ($brand+'.lnk')),'Free-Rebuild.exe'),@((Join-Path $programs ('卸载 '+$brand+'.lnk')),'Uninstall.exe')); foreach($item in $items){ if(Test-Path -LiteralPath $item[0]){ $link=$shell.CreateShortcut($item[0]); $expected=Join-Path $env:FREE_REBUILD_INSTALL_TARGET $item[1]; if([string]::Equals($link.TargetPath,$expected,[StringComparison]::OrdinalIgnoreCase)){ if($env:FREE_REBUILD_INSTALL_REMOVE_SHORTCUTS -eq '1'){ Remove-Item -LiteralPath $item[0] -ErrorAction Stop } } elseif(-not $legacy -and $env:FREE_REBUILD_INSTALL_REMOVE_SHORTCUTS -ne '1'){ exit 26 } } }; if($env:FREE_REBUILD_INSTALL_REMOVE_SHORTCUTS -eq '1' -and (Test-Path -LiteralPath $programs)){ if(@(Get-ChildItem -LiteralPath $programs -Force).Count -eq 0){ [IO.Directory]::Delete($programs) } } }; exit 0 } catch { exit 27 }`,target,{FREE_REBUILD_INSTALL_REMOVE_SHORTCUTS:remove?'1':'0',FREE_REBUILD_INSTALL_LEGACY_SHORTCUTS_ONLY:legacyOnly?'1':'0'});
  if(result.status===26)throw Error('桌面或开始菜单已有其他目标的同名快捷方式，已保留并停止安装');
  if(result.status!==0)throw Error('当前用户快捷方式检查或清理失败，已停止操作');
}
function systemSnapshot(target,transaction){
  const result=powershell(String.raw`$ErrorActionPreference='Stop'; try { $k=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($env:FREE_REBUILD_INSTALL_REGISTRY); $values=@(); if($null -ne $k){ try { foreach($name in $k.GetValueNames()){ $kind=$k.GetValueKind($name).ToString(); $value=$k.GetValue($name,$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames); if($kind -eq 'QWord'){ $value=$value.ToString() }; $values+=@{name=$name;kind=$kind;value=$value} } } finally { $k.Dispose() } }; $links=@(); foreach($brand in @('Flyme','Free Rebuild')){ $programs=Join-Path ([Environment]::GetFolderPath('Programs')) $brand; $links+=@((Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) ($brand+'.lnk')),(Join-Path $programs ($brand+'.lnk')),(Join-Path $programs ('卸载 '+$brand+'.lnk'))) }; $run=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($env:FREE_REBUILD_INSTALL_RUN_SUBKEY); $startup=$null; if($null -ne $run){ try { $value=$run.GetValue($env:FREE_REBUILD_INSTALL_STARTUP_NAME,$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames); $exe=Join-Path $env:FREE_REBUILD_INSTALL_TARGET 'Free-Rebuild.exe'; if(($value -is [string]) -and ([string]::Equals($value.Trim(),$exe,[StringComparison]::OrdinalIgnoreCase) -or [string]::Equals($value.Trim(),('"'+$exe+'"'),[StringComparison]::OrdinalIgnoreCase))){ $startup=@{name=$env:FREE_REBUILD_INSTALL_STARTUP_NAME;value=$value} } } finally { $run.Dispose() } }; @{registryExists=($null -ne $k);values=$values;links=$links;startup=$startup}|ConvertTo-Json -Depth 8 -Compress; exit 0 } catch { exit 28 }`,target,{FREE_REBUILD_INSTALL_REGISTRY:UNINSTALL_REGISTRY,FREE_REBUILD_INSTALL_STARTUP_NAME:'FreeRebuildLocal-'+sha256(path.win32.normalize(path.join(target,'Free-Rebuild.exe')).toLowerCase()).slice(0,24)});
  if(result.status!==0)throw Error('无法保存本安装的注册表和快捷方式原状态，未改动程序');
  const snapshot=JSON.parse(result.stdout);snapshot.links=snapshot.links.map((file,index)=>{
    noLinks(file);const exists=fs.existsSync(file),backup='link-'+index+'.lnk';if(exists)fs.copyFileSync(file,path.join(transaction,backup),fs.constants.COPYFILE_EXCL);return{path:file,exists,backup};
  });return snapshot;
}
function restoreSystem(target,transaction,snapshot){
  const snapshotFile=path.join(transaction,'system.json');fs.writeFileSync(snapshotFile,JSON.stringify(snapshot));
  const result=powershell(String.raw`$ErrorActionPreference='Stop'; try { $saved=Get-Content -LiteralPath $env:FREE_REBUILD_INSTALL_SNAPSHOT -Raw -Encoding UTF8|ConvertFrom-Json; $current=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($env:FREE_REBUILD_INSTALL_REGISTRY); if($null -ne $current){ try { $location=$current.GetValue('InstallLocation',$null); if(($null -ne $location) -and -not [string]::Equals($location,$env:FREE_REBUILD_INSTALL_TARGET,[StringComparison]::OrdinalIgnoreCase)){throw 'registration ownership changed'} } finally {$current.Dispose()} }; [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($env:FREE_REBUILD_INSTALL_REGISTRY,$false); if($saved.registryExists){ $k=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($env:FREE_REBUILD_INSTALL_REGISTRY); try { foreach($entry in $saved.values){ $kind=[Microsoft.Win32.RegistryValueKind][Enum]::Parse([Microsoft.Win32.RegistryValueKind],$entry.kind); $value=$entry.value; if($entry.kind -in @('Binary','None')){$value=[byte[]]$value}; if($entry.kind -eq 'MultiString'){$value=[string[]]$value}; if($entry.kind -eq 'DWord'){$value=[int]$value}; if($entry.kind -eq 'QWord'){$value=[long]$value}; $k.SetValue($entry.name,$value,$kind) } } finally {$k.Dispose()} }; if($null -ne $saved.startup){ $run=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($env:FREE_REBUILD_INSTALL_RUN_SUBKEY); try { $value=$run.GetValue($saved.startup.name,$null); if(($null -ne $value) -and $value -ne $saved.startup.value){throw 'startup ownership changed'}; $run.SetValue($saved.startup.name,$saved.startup.value,[Microsoft.Win32.RegistryValueKind]::String) } finally {$run.Dispose()} }; exit 0 } catch { exit 29 }`,target,{FREE_REBUILD_INSTALL_REGISTRY:UNINSTALL_REGISTRY,FREE_REBUILD_INSTALL_SNAPSHOT:snapshotFile});
  if(result.status!==0)throw Error('注册表原状态恢复失败，事务备份已保留：'+transaction);
  shortcuts(target);shortcuts(target,{remove:true});
  for(const link of snapshot.links)if(link.exists){noLinks(link.path);const backup=path.join(transaction,link.backup);if(fs.existsSync(link.path)){if(sha256(fs.readFileSync(link.path))===sha256(fs.readFileSync(backup)))continue;throw Error('回滚时快捷方式归属变化，保留当前文件：'+link.path);}fs.mkdirSync(path.dirname(link.path),{recursive:true});fs.copyFileSync(backup,link.path,fs.constants.COPYFILE_EXCL);}
}
function transactionPath(source,requested){
  const base=path.join(os.tmpdir(),'Free-Rebuild-installer-backups'),transaction=path.resolve(requested||path.join(base,'transaction-'+crypto.randomUUID()));
  if(path.dirname(transaction)!==path.resolve(base)||!/^transaction-[0-9a-f-]{36}$/i.test(path.basename(transaction)))throw Error('事务备份目录不在专用隔离范围');noLinks(transaction);return transaction;
}
function internalPath(target,local){
  if(local===MANIFEST||local==='Uninstall.exe'){const full=path.join(target,local);noLinks(full);return full;}return below(target,local);
}
function writeJournal(transaction,journal){
  const temporary=path.join(transaction,'journal-'+crypto.randomUUID()+'.tmp');try{fs.writeFileSync(temporary,JSON.stringify(journal,null,2)+'\n',{flag:'wx'});fs.renameSync(temporary,path.join(transaction,'journal.json'));}finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
}
function beginTransaction(target,records,{transaction,source,system=false,mode='install',writePlan=writeJournal}={}){
  transaction=transactionPath(source||target,transaction);const relative=path.relative(target,transaction);if(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep))throw Error('事务备份必须位于安装目录之外');
  fs.mkdirSync(path.dirname(transaction),{recursive:true});fs.mkdirSync(transaction);fs.mkdirSync(path.join(transaction,'files'));
  const journal={schema:1,product:PRODUCT,target,mode,records:[],system:null};
  try{
    for(const [local,nextHash]of records){const full=internalPath(target,local),exists=fs.existsSync(full),entry={path:local,existed:exists,nextHash};if(exists){if(!fs.statSync(full).isFile())throw Error('程序文件位置不是普通文件：'+local);entry.previousHash=sha256(fs.readFileSync(full));const backup=internalPath(path.join(transaction,'files'),local);fs.mkdirSync(path.dirname(backup),{recursive:true});fs.copyFileSync(full,backup,fs.constants.COPYFILE_EXCL);if(sha256(fs.readFileSync(backup))!==entry.previousHash)throw Error('程序备份校验失败');}journal.records.push(entry);}
    if(system)journal.system=systemSnapshot(target,transaction);writePlan(transaction,journal);return{transaction,journal};
  }catch(error){fs.rmSync(transaction,{recursive:true,force:true});throw error;}
}
function readTransaction(target,transaction){
  target=path.resolve(target);transaction=transactionPath(target,transaction);noLinks(target);
  noLinks(path.join(transaction,'journal.json'));const journal=JSON.parse(fs.readFileSync(path.join(transaction,'journal.json'),'utf8'));
  if(journal.schema!==1||journal.product!==PRODUCT||journal.target!==target||!['install','uninstall'].includes(journal.mode)||!Array.isArray(journal.records))throw Error('事务备份身份无效');
  const seen=new Set();for(const entry of journal.records){internalPath(target,entry.path);if(seen.has(entry.path.toLowerCase())||typeof entry.existed!=='boolean'||entry.existed&&!/^[a-f0-9]{64}$/.test(entry.previousHash))throw Error('事务备份文件记录无效');seen.add(entry.path.toLowerCase());if(entry.existed){const backup=internalPath(path.join(transaction,'files'),entry.path);if(sha256(fs.readFileSync(backup))!==entry.previousHash)throw Error('事务备份文件校验失败');}}
  return{transaction,journal};
}
function copyAtomic(source,output){
  noLinks(output);fs.mkdirSync(path.dirname(output),{recursive:true});const temporary=path.join(path.dirname(output),'.free-rebuild-copy-'+crypto.randomUUID());
  try{fs.copyFileSync(source,temporary,fs.constants.COPYFILE_EXCL);fs.renameSync(temporary,output);}finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
}
function rollbackTransaction(target,transaction){
  const state=readTransaction(target,transaction),{journal}=state,errors=[];
  for(const entry of journal.records){try{
    const output=internalPath(target,entry.path);
    if(journal.mode==='uninstall'&&fs.existsSync(output))continue; // Uninstall only deletes; surviving files remain untouched.
    if(fs.existsSync(output)){
      const currentHash=sha256(fs.readFileSync(output));if(entry.existed&&currentHash===entry.previousHash)continue;
      if(!entry.nextHash||currentHash!==entry.nextHash)throw Error('回滚时文件归属变化：'+entry.path);
    }
    if(entry.existed)copyAtomic(internalPath(path.join(transaction,'files'),entry.path),output);else if(fs.existsSync(output))fs.unlinkSync(output);
  }catch(error){errors.push(error.message);}}
  if(journal.system)try{restoreSystem(target,state.transaction,journal.system);}catch(error){errors.push(error.message);}
  if(errors.length)throw Error('未能完整恢复，备份保留于 '+state.transaction+'：'+errors.join('；'));
  return state;
}
function finalizeTransaction(target,transaction){const state=readTransaction(target,transaction);fs.rmSync(state.transaction,{recursive:true,force:true});}
function directories(files){
  const values=new Set();for(const entry of files){let directory=path.posix.dirname(entry.path);while(directory!=='.'){values.add(directory);directory=path.posix.dirname(directory);}}
  return [...values].sort((a,b)=>b.split('/').length-a.split('/').length||b.localeCompare(a));
}
function removeEmptyDirectories(target,files){
  for(const local of directories(files)){const full=below(target,local+'/placeholder');try{fs.rmdirSync(path.dirname(full));}catch(error){if(!['ENOENT','ENOTEMPTY','EEXIST'].includes(error.code))throw error;}}
}
function installPayload(source,target,previousHash,currentHash,{running=checkRunning,links=shortcuts,transaction,system=false,keepTransaction=false,afterMutation=()=>{},writePlan=writeJournal}={}){
  source=path.resolve(source);target=path.resolve(target);noLinks(source);noLinks(target);
  const contains=(parent,child)=>{const relative=path.relative(parent,child);return !relative||relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);};
  if(contains(source,target)||contains(target,source))throw Error('安装源与目标不能重叠');
  const next=readManifest(source,currentHash);checkFiles(source,next);
  const manifestFile=path.join(target,MANIFEST);let previous=null;
  if(fs.existsSync(manifestFile)){if(!previousHash)throw Error('目录已有未登记安装清单，拒绝覆盖');previous=readManifest(target,previousHash);checkFiles(target,previous,{missingAllowed:true});}
  else if(previousHash)throw Error('已登记安装缺少清单，拒绝覆盖');
  const oldPaths=new Set(previous?.files.map(item=>item.path.toLowerCase())||[]);
  for(const entry of next.files){const full=below(target,entry.path);if(fs.existsSync(full)&&!oldPaths.has(entry.path.toLowerCase()))throw Error('目标包含同名未知文件，已保留：'+entry.path);}
  const uninstaller=path.join(target,'Uninstall.exe');noLinks(uninstaller);
  if(!previous&&fs.existsSync(uninstaller))throw Error('目标包含未知卸载程序，拒绝覆盖');
  // Released updaters inherit FLYME_UPDATE_PLAN when they launch this installer.
  // Their main process may have exited while its embedded clients are still closing.
  running(target,previous&&process.env.FLYME_UPDATE_PLAN?120000:0);links(target);fs.mkdirSync(target,{recursive:true});
  const recordMap=new Map((previous?.files||[]).map(entry=>[entry.path.toLowerCase(),[entry.path,null]]));for(const entry of next.files)recordMap.set(entry.path.toLowerCase(),[entry.path,entry.sha256]);recordMap.set(MANIFEST,[MANIFEST,currentHash||sha256(fs.readFileSync(path.join(source,MANIFEST)))]);
  if(fs.existsSync(path.join(source,'Uninstall.exe')))recordMap.set('uninstall.exe',['Uninstall.exe',sha256(fs.readFileSync(path.join(source,'Uninstall.exe')))]);
  const records=new Map(recordMap.values()),state=beginTransaction(target,records,{transaction,source,system,writePlan});let mutations=0;
  const changed=local=>afterMutation(++mutations,local);
  try{
    // Snapshot both names before migrating only links owned by this install.
    if(system)shortcuts(target,{remove:true,legacyOnly:true});
    for(const entry of next.files){copyAtomic(path.join(source,...entry.path.split('/')),below(target,entry.path));changed(entry.path);}
    const currentPaths=new Set(next.files.map(entry=>entry.path.toLowerCase()));
    for(const entry of previous?.files||[])if(!currentPaths.has(entry.path.toLowerCase())){const full=below(target,entry.path);if(fs.existsSync(full)){fs.unlinkSync(full);changed(entry.path);}}
    copyAtomic(path.join(source,MANIFEST),manifestFile);changed(MANIFEST);
    if(records.has('Uninstall.exe')){copyAtomic(path.join(source,'Uninstall.exe'),uninstaller);changed('Uninstall.exe');}
    checkFiles(target,next);if(previous)removeEmptyDirectories(target,previous.files);
    if(!keepTransaction)finalizeTransaction(target,state.transaction);return{...next,transaction:state.transaction};
  }catch(error){
    try{rollbackTransaction(target,state.transaction);finalizeTransaction(target,state.transaction);}catch(rollback){throw Error(error.message+'；'+rollback.message);}
    throw Error(error.message+'；程序文件和安装登记已恢复，可关闭占用后重试');
  }
}
function checkUninstall(target,expectedHash,{running=checkRunning}={}){
  target=path.resolve(target);noLinks(target);const manifest=readManifest(target,expectedHash);checkFiles(target,manifest,{missingAllowed:true});running(target);return manifest;
}
function beginUninstall(target,expectedHash,{transaction,system=true,running=checkRunning}={}){
  target=path.resolve(target);const manifest=checkUninstall(target,expectedHash,{running}),records=new Map(manifest.files.map(entry=>[entry.path,null]));records.set(MANIFEST,null);records.set('Uninstall.exe',null);return beginTransaction(target,records,{transaction,source:target,system,mode:'uninstall'});
}
function commitUninstall(target,transaction,expectedHash){
  const state=readTransaction(target,transaction);
  try{
    clearStartup(target);shortcuts(target,{remove:true});
    const result=powershell(String.raw`$ErrorActionPreference='Stop'; try { $key=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($env:FREE_REBUILD_INSTALL_REGISTRY); if($null -eq $key){throw 'registration missing'}; try { if(-not [string]::Equals($key.GetValue('InstallLocation',$null),$env:FREE_REBUILD_INSTALL_TARGET,[StringComparison]::OrdinalIgnoreCase) -or $key.GetValue('PayloadManifestSha256',$null) -ne $env:FREE_REBUILD_INSTALL_EXPECTED_HASH){throw 'registration ownership changed'} } finally {$key.Dispose()}; [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($env:FREE_REBUILD_INSTALL_REGISTRY,$false); exit 0 } catch { exit 30 }`,target,{FREE_REBUILD_INSTALL_REGISTRY:UNINSTALL_REGISTRY,FREE_REBUILD_INSTALL_EXPECTED_HASH:expectedHash});
    if(result.status!==0)throw Error('卸载登记清理失败');return state;
  }catch(error){try{rollbackTransaction(target,transaction);}catch(rollback){throw Error(error.message+'；'+rollback.message);}throw Error(error.message+'；程序和安装登记已恢复，可重试');}
}
if(require.main===module){
  try{
    const [operation,...args]=process.argv.slice(2);
    const transaction=process.env.FREE_REBUILD_INSTALLER_TRANSACTION;
    let state;
    if(operation==='install'&&args.length===4)state=installPayload(...args,{transaction,system:true,keepTransaction:true});
    else if(operation==='begin-uninstall'&&args.length===2)state=beginUninstall(...args,{transaction});
    else if(operation==='commit-uninstall'&&args.length===2)commitUninstall(args[0],transaction,args[1]);
    else if(operation==='rollback'&&args.length===1)rollbackTransaction(args[0],transaction);
    else if(operation==='finalize'&&args.length===1)finalizeTransaction(args[0],transaction);
    else throw Error('安装辅助命令无效');
    if(state&&process.env.FREE_REBUILD_INSTALLER_TRANSACTION_FILE){
      try{fs.writeFileSync(process.env.FREE_REBUILD_INSTALLER_TRANSACTION_FILE,state.transaction,'utf16le');}
      catch(error){const target=operation==='install'?args[1]:args[0];try{rollbackTransaction(target,state.transaction);finalizeTransaction(target,state.transaction);}catch(rollback){throw Error(error.message+'；'+rollback.message);}throw Error(error.message+'；事务位置写入失败，程序已恢复');}
    }
  }catch(error){
    if(process.env.FREE_REBUILD_INSTALLER_ERROR)try{fs.writeFileSync(process.env.FREE_REBUILD_INSTALLER_ERROR,error.message,'utf16le');}catch{}
    console.error(error.message);process.exitCode=error.exitCode===23?23:1;
  }
}
module.exports={PRODUCT,MANIFEST,sha256,relativeFile,noLinks,parseManifest,readManifest,createManifest,checkFiles,installPayload,checkUninstall,beginUninstall,rollbackTransaction,finalizeTransaction,directories};
