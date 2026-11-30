$ErrorActionPreference = 'Stop'
$client = Get-CimInstance Win32_Process -Filter ("ProcessId=" + [uint32]$env:FLYME_TEST_INPUT_PID)
if ($client.ParentProcessId -ne [uint32]$env:FLYME_TEST_PARENT_PID -or $client.ExecutablePath -ne $env:FLYME_TEST_SIGNAL_EXE) {throw 'Not the isolated Flyme-owned Signal client'}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class SignalTestStall {
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
    [DllImport("kernel32.dll")] public static extern IntPtr OpenThread(uint access,bool inherit,uint thread);
    [DllImport("kernel32.dll")] public static extern uint SuspendThread(IntPtr thread);
    [DllImport("kernel32.dll")] public static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr thread);
}
'@
[uint32]$owner = 0
$tid = [SignalTestStall]::GetWindowThreadProcessId([IntPtr]::new([long]$env:FLYME_TEST_INPUT_HWND), [ref]$owner)
if ($tid -eq 0 -or $owner -ne $client.ProcessId) {throw 'Signal HWND no longer matches owned process'}
$thread = [SignalTestStall]::OpenThread(2,$false,$tid)
if ($thread -eq [IntPtr]::Zero) {throw 'Cannot access the owned GUI thread'}
try {
    if ([SignalTestStall]::SuspendThread($thread) -eq [uint32]::MaxValue) {throw 'Cannot suspend owned GUI thread'}
    try {
        [IO.File]::WriteAllText((Join-Path $env:FLYME_TEST_DIR 'switch-test-stall-start'),[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds().ToString())
        Start-Sleep -Milliseconds 15000
    } finally {
        if ([SignalTestStall]::ResumeThread($thread) -eq [uint32]::MaxValue) {throw 'Cannot resume owned GUI thread'}
    }
    [IO.File]::WriteAllText((Join-Path $env:FLYME_TEST_DIR 'switch-test-stall-end'),[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds().ToString())
} finally {
    $null = [SignalTestStall]::CloseHandle($thread)
}
