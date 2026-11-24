$ErrorActionPreference='Stop'
function Get-FlymeFileHash($File) {
  $stream=[IO.File]::OpenRead($File);$hash=[Security.Cryptography.SHA256]::Create()
  try {return [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-','').ToLowerInvariant()} finally {$hash.Dispose();$stream.Dispose()}
}
function Write-FlymeUpdateJson($File,$Value) {
  $temporary=$File+'.'+[Guid]::NewGuid().ToString('N')+'.tmp'
  [IO.File]::WriteAllText($temporary,($Value|ConvertTo-Json -Depth 5 -Compress),(New-Object Text.UTF8Encoding($false)))
  Move-Item -LiteralPath $temporary -Destination $File -Force
}
function Read-FlymeInstallation($Target,$Version) {
  $Target=[IO.Path]::GetFullPath($Target)
  $key=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Uninstall\FreeRebuildLocal')
  if($null -eq $key){throw '未找到当前用户的安装登记'}
  try {
    $location=$key.GetValue('InstallLocation',$null)
    $installed=$key.GetValue('DisplayVersion',$null)
    $hash=$key.GetValue('PayloadManifestSha256',$null)
  } finally {$key.Dispose()}
  if(-not [string]::Equals($location,$Target,[StringComparison]::OrdinalIgnoreCase) -or $installed -ne $Version -or $hash -notmatch '^[a-f0-9]{64}$'){throw '安装目录或版本登记不匹配'}
  $file=Join-Path $Target 'install-manifest.json'
  if((Get-FlymeFileHash $file) -ne $hash){throw '已安装清单校验失败'}
  $manifest=[IO.File]::ReadAllText($file)|ConvertFrom-Json
  if($manifest.product -ne 'free-rebuild-local' -or $manifest.schema -ne 1 -or $manifest.version -ne $Version){throw '已安装清单身份不匹配'}
  return @{version=$installed;manifestSha256=$hash}
}
function Start-FlymeApplication($Target) {
  foreach($name in @('NODE_OPTIONS','NODE_PATH','ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION','FLYME_UPDATE_PLAN','FLYME_UPDATE_CODE','FLYME_UPDATE_PS')){[Environment]::SetEnvironmentVariable($name,$null,'Process')}
  Start-Process -FilePath (Join-Path $Target 'Free-Rebuild.exe') -WorkingDirectory $Target -WindowStyle Normal
}
function Install-FlymePackage($Installer,$Target) {
  foreach($name in @('NODE_OPTIONS','NODE_PATH','ELECTRON_RUN_AS_NODE')){[Environment]::SetEnvironmentVariable($name,$null,'Process')}
  $process=Start-Process -FilePath $Installer -ArgumentList ('/S /D='+$Target) -WorkingDirectory ([IO.Path]::GetDirectoryName($Installer)) -WindowStyle Hidden -Wait -PassThru
  if($process.ExitCode -eq 23){throw '等待当前安装目录内的 Flyme 或 Signal 进程退出超时。请退出旧版窗口及托盘后重试。'}
  if($process.ExitCode -ne 0){throw ('安装未完成（退出码 '+$process.ExitCode+'），请保留原安装目录检查')}
}
function Show-FlymeUpdateError($Message) {
  Add-Type -AssemblyName System.Windows.Forms
  [void][Windows.Forms.MessageBox]::Show(('更新未完成：'+$Message+"`r`n请保留原安装目录；可重新下载安装包修复。"),'Flyme 更新失败')
}
function Watch-FlymeUpdate($PlanFile) {
  $process=$null;$plan=$null;$stopped=$false
  try {
    $plan=[IO.File]::ReadAllText($PlanFile)|ConvertFrom-Json
    $job=[IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($PlanFile))
    $cancel=Join-Path $job 'cancel.json';$commit=Join-Path $job 'commit.json'
    if(Test-Path -LiteralPath $cancel){$stopped=$true;return}
    $process=Start-Process -FilePath $env:FLYME_UPDATE_PS -ArgumentList @('-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',$env:FLYME_UPDATE_CODE) -WorkingDirectory $job -WindowStyle Hidden -PassThru
    $null=$process.Handle
    Write-FlymeUpdateJson (Join-Path $job 'helper.json') @{pid=$process.Id;startTicks=$process.StartTime.ToUniversalTime().Ticks.ToString();token=$plan.token}
    while(-not $process.WaitForExit(80)) {
      # The normal handoff is irreversible here. Never cancel a committed job.
      if(Test-Path -LiteralPath $commit){return}
      if(Test-Path -LiteralPath $cancel){
        $request=[IO.File]::ReadAllText($cancel)|ConvertFrom-Json
        if($request.token -ne $plan.token){throw '更新取消身份不匹配'}
        if(-not $process.HasExited){$process.Kill()}
        if(-not $process.WaitForExit(5000)){throw '更新辅助进程仍未退出'}
        $stopped=$true;return
      }
    }
    $stopped=$true
  } catch {
    if($null -eq $process){$stopped=$true}
    if($null -ne $plan -and -not (Test-Path -LiteralPath $plan.ready)){Write-FlymeUpdateJson $plan.ready @{ok=$false;message=$_.Exception.Message}}
    throw
  } finally {
    if($stopped -and $null -ne $plan){Write-FlymeUpdateJson (Join-Path $job 'stopped.json') @{token=$plan.token;helperStopped=$true}}
    if($null -ne $process){$process.Dispose()}
  }
}
function Invoke-FlymeUpdate($PlanFile) {
  $plan=$null;$parent=$null;$startupLock=$null;$exited=$false
  try {
    $plan=[IO.File]::ReadAllText($PlanFile)|ConvertFrom-Json
    if($plan.version -notmatch '^\d+\.\d+\.\d+$' -or $plan.sha256 -notmatch '^[a-f0-9]{64}$' -or $plan.size -lt 2 -or $plan.size -gt 1073741824){throw '更新计划无效'}
    $job=[IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($PlanFile))
    if([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($plan.installer)) -ne $job -or [IO.Path]::GetFileName($plan.installer) -ne ('Flyme-'+$plan.version+'-windows-x64-setup.exe')){throw '更新文件路径不匹配'}
    if([IO.Path]::GetFullPath($plan.ready) -ne (Join-Path $job 'ready.json') -or [IO.Path]::GetFullPath($plan.result) -ne (Join-Path ([IO.Path]::GetDirectoryName($job)) 'result.json')){throw '更新结果路径不匹配'}
    $null=Read-FlymeInstallation $plan.directory $plan.oldVersion
    if((Get-Item -LiteralPath $plan.installer).Length -ne $plan.size -or (Get-FlymeFileHash $plan.installer) -ne $plan.sha256){throw '安装包再次校验失败'}
    $parent=[Diagnostics.Process]::GetProcessById([int]$plan.parentPid)
    if(-not [string]::Equals($parent.MainModule.FileName,(Join-Path $plan.directory 'Free-Rebuild.exe'),[StringComparison]::OrdinalIgnoreCase)){throw '退出进程与当前安装不匹配'}
    $lockFile=Join-Path ([IO.Path]::GetDirectoryName($job)) 'installing.lock'
    $startupLock=[IO.File]::Open($lockFile,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None)
    Write-FlymeUpdateJson $plan.ready @{ok=$true}
    if(-not $parent.WaitForExit(120000)){throw '等待软件正常退出超时，未启动安装'}
    $exited=$true
    $commitFile=Join-Path $job 'commit.json'
    # A normal close/restart while the worker was preparing cancels this update.
    if((Test-Path -LiteralPath (Join-Path $job 'cancel.json')) -or -not (Test-Path -LiteralPath $commitFile)){return}
    $commit=[IO.File]::ReadAllText($commitFile)|ConvertFrom-Json
    if($commit.version -ne $plan.version -or $commit.sha256 -ne $plan.sha256){throw '更新提交身份不匹配'}
    $null=Read-FlymeInstallation $plan.directory $plan.oldVersion
    if((Get-FlymeFileHash $plan.installer) -ne $plan.sha256){throw '退出后安装包校验失败'}
    Install-FlymePackage $plan.installer $plan.directory
    $null=Read-FlymeInstallation $plan.directory $plan.version
    $message='已更新到 '+$plan.version
    try {
      $cache=[IO.Path]::GetDirectoryName($job)
      Set-Location -LiteralPath $cache
      [IO.Directory]::SetCurrentDirectory($cache)
      Remove-Item -LiteralPath $plan.installer,$PlanFile,$plan.ready,$commitFile
      $identity=Join-Path $job 'helper.json';if(Test-Path -LiteralPath $identity){Remove-Item -LiteralPath $identity}
      [IO.Directory]::Delete($job)
    } catch {$message+='；更新缓存未能清理：'+$_.Exception.Message}
    Write-FlymeUpdateJson $plan.result @{phase='updated';version=$plan.version;message=$message}
    $startupLock.Dispose();$startupLock=$null
    Start-FlymeApplication $plan.directory
  } catch {
    $message=$_.Exception.Message
    if($null -ne $startupLock){$startupLock.Dispose();$startupLock=$null}
    if($null -ne $plan){
      Write-FlymeUpdateJson $plan.result @{phase='error';version=$plan.version;message=('重启更新未完成：'+$message)}
      if(-not (Test-Path -LiteralPath $plan.ready)){Write-FlymeUpdateJson $plan.ready @{ok=$false;message=$message}}
    }
    if($exited){Show-FlymeUpdateError $message}
    exit 1
  } finally {
    if($null -ne $startupLock){$startupLock.Dispose()}
    if($null -ne $parent){$parent.Dispose()}
  }
}
