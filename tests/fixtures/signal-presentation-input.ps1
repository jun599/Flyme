$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class SignalInput {
    [StructLayout(LayoutKind.Sequential)] public struct Point {public int X,Y;}
    [StructLayout(LayoutKind.Sequential)] public struct Rect {public int X,Y,Right,Bottom;}
    [StructLayout(LayoutKind.Sequential)] public struct ThreadInfo {public int size,flags;public IntPtr active,focus,capture,menu,move,caret;public Rect rect;}
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr awareness);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd,out Rect rect);
    [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hwnd,out Rect rect);
    [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hwnd,ref Point point);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] public static extern bool IsChild(IntPtr parent,IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
    [DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(uint thread,ref ThreadInfo info);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr window,uint flag);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr window);
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint thread,uint other,bool join);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint dx,uint dy,uint data,UIntPtr extra);
    [DllImport("user32.dll")] public static extern void keybd_event(byte code,byte scan,uint flags,UIntPtr extra);
}
'@
$null = [SignalInput]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))
$child = [IntPtr]::new([long]$env:FLYME_TEST_INPUT_HWND)
[uint32]$owner = 0
$null = [SignalInput]::GetWindowThreadProcessId($child,[ref]$owner)
if ($owner -ne [uint32]$env:FLYME_TEST_INPUT_PID) {throw 'Unexpected child HWND owner'}
if ($env:FLYME_TEST_INPUT_MODE -in @('click','host-tab')) {
    $root=[SignalInput]::GetAncestor($child,2)
    [uint32]$rootOwner=0
    $null=[SignalInput]::GetWindowThreadProcessId($root,[ref]$rootOwner)
    if ($rootOwner -ne [uint32]$env:FLYME_TEST_PARENT_PID) {throw 'Not the isolated test Flyme host'}
    if ([SignalInput]::GetForegroundWindow() -ne $root) {
        $null=(New-Object -ComObject WScript.Shell).AppActivate([int]$rootOwner)
        $fg=[SignalInput]::GetForegroundWindow()
        if ($fg -ne $root) {
            [uint32]$fgPid=0
            $fgThread=[SignalInput]::GetWindowThreadProcessId($fg,[ref]$fgPid)
            $me=[SignalInput]::GetCurrentThreadId()
            $joined=$fgThread -ne 0 -and [SignalInput]::AttachThreadInput($me,$fgThread,$true)
            try {
                $null=[SignalInput]::BringWindowToTop($root)
                $null=[SignalInput]::SetForegroundWindow($root)
            } finally {if ($joined) {$null=[SignalInput]::AttachThreadInput($me,$fgThread,$false)}}
        }
        Start-Sleep -Milliseconds 200
    }
    $r = New-Object SignalInput+Rect
    if (-not [SignalInput]::GetWindowRect($child,[ref]$r)) {throw 'Missing Signal child'}
    $p = New-Object SignalInput+Point
    $scale = [SignalInput]::GetDpiForWindow($child)/96.0
    $null = [SignalInput]::GetClientRect($child,[ref]$r)
    $p.X = [int]([double]$env:FLYME_TEST_INPUT_X*$scale)
    $p.Y = [int]($r.Bottom + ([double]$env:FLYME_TEST_INPUT_Y-[double]$env:FLYME_TEST_INNER_HEIGHT)*$scale)
    $null=[SignalInput]::ClientToScreen($child,[ref]$p)
    $hit = [SignalInput]::WindowFromPoint($p)
    if ($env:FLYME_TEST_INPUT_MODE -eq 'host-tab') {
        [uint32]$targetOwner=0
        $null=[SignalInput]::GetWindowThreadProcessId($hit,[ref]$targetOwner)
        if($targetOwner -ne $rootOwner) {throw 'Host tab is covered by another process'}
    }
    if ($hit -ne $child -and -not [SignalInput]::IsChild($child,$hit)) {
        [uint32]$other=0
        $null=[SignalInput]::GetWindowThreadProcessId($hit,[ref]$other)
        throw "Unexpected surface at ($($p.X),$($p.Y)): hit=$hit pid=$other expected=$owner child=$child"
    }
    if (-not [SignalInput]::SetCursorPos($p.X,$p.Y)) {throw 'Mouse not accessible'}
    $sentAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    [SignalInput]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
    [SignalInput]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
} else {
    $info = New-Object SignalInput+ThreadInfo
    $info.size = [Runtime.InteropServices.Marshal]::SizeOf($info)
    if (-not [SignalInput]::GetGUIThreadInfo(0,[ref]$info)) {throw 'Desktop focus unavailable'}
    if ($info.focus -ne $child -and -not [SignalInput]::IsChild($child,$info.focus)) {
        [uint32]$other=0
        $null=[SignalInput]::GetWindowThreadProcessId($info.focus,[ref]$other)
        throw "Physical keyboard focus belongs to hwnd=$($info.focus) pid=$other instead of expected=$owner, host=$env:FLYME_TEST_PARENT_PID"
    }
    $sentAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    [SignalInput]::keybd_event(0x51,0,0,[UIntPtr]::Zero)
    [SignalInput]::keybd_event(0x51,0,2,[UIntPtr]::Zero)
}
Write-Output $sentAt
