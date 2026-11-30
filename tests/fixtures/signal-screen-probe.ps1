$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class PaintProbe {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left,Top,Right,Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int X,Y; }
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h,uint cmd);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out Rect r);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll",SetLastError=true)] public static extern bool GetWindowDisplayAffinity(IntPtr h,out uint affinity);
  [DllImport("user32.dll",EntryPoint="GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr(IntPtr h,int index);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h,StringBuilder b,int n);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h,int attr,out int value,int size);
}
'@
$null = [PaintProbe]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))
$parent = [IntPtr]::new([long]$env:SIGNAL_PAINT_PARENT)
$child = [IntPtr]::new([long]$env:SIGNAL_PAINT_CHILD)
function Window-State([IntPtr]$handle) {
  [uint32]$owner = 0
  $thread = [PaintProbe]::GetWindowThreadProcessId($handle,[ref]$owner)
  if ($thread -eq 0) { throw 'Window disappeared' }
  $rect = New-Object PaintProbe+Rect
  if (-not [PaintProbe]::GetWindowRect($handle,[ref]$rect)) { throw 'Cannot read window rectangle' }
  $class = New-Object System.Text.StringBuilder 256
  $null = [PaintProbe]::GetClassName($handle,$class,256)
  [int]$cloaked = 0
  $hr = [PaintProbe]::DwmGetWindowAttribute($handle,14,[ref]$cloaked,4)
  [uint32]$affinity=0
  $affinityOk=[PaintProbe]::GetWindowDisplayAffinity($handle,[ref]$affinity)
  $affinityError=[System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
  return @{handle=$handle.ToInt64().ToString();pid=$owner;thread=$thread;parent=[PaintProbe]::GetParent($handle).ToInt64().ToString();visible=[PaintProbe]::IsWindowVisible($handle);style=[PaintProbe]::GetWindowLongPtr($handle,-16).ToInt64().ToString('X');exStyle=[PaintProbe]::GetWindowLongPtr($handle,-20).ToInt64().ToString('X');class=$class.ToString();rect=@{x=$rect.Left;y=$rect.Top;width=$rect.Right-$rect.Left;height=$rect.Bottom-$rect.Top};cloaked=$cloaked;cloakedResult=$hr;displayAffinity=$affinity;displayAffinityOk=$affinityOk;displayAffinityError=$affinityError}
}
$parentState = Window-State $parent
$childState = Window-State $child
$containerState = Window-State ([PaintProbe]::GetParent($child))
if ($parentState.pid -ne [uint32]$env:SIGNAL_PAINT_PARENT_PID -or $childState.pid -ne [uint32]$env:SIGNAL_PAINT_CHILD_PID) { throw 'Window identity mismatch' }
$foreground = [PaintProbe]::GetForegroundWindow().ToInt64().ToString()
if($foreground -ne $parent.ToInt64().ToString()) { @{foreground=$foreground;waitingForForeground=$true} | ConvertTo-Json -Compress; exit 0 }
$siblings = @(for($h=[PaintProbe]::GetWindow($parent,5);$h -ne [IntPtr]::Zero;$h=[PaintProbe]::GetWindow($h,2)){ Window-State $h })
$children = @(for($h=[PaintProbe]::GetWindow($child,5);$h -ne [IntPtr]::Zero;$h=[PaintProbe]::GetWindow($h,2)){ Window-State $h })
$underPoints = @(foreach($offset in @(@(0.15,0.15),@(0.5,0.5),@(0.85,0.85))){
  $point=New-Object PaintProbe+Point
  $point.X=[int]($childState.rect.x+$childState.rect.width*$offset[0]);$point.Y=[int]($childState.rect.y+$childState.rect.height*$offset[1])
  @{x=$point.X;y=$point.Y;window=(Window-State ([PaintProbe]::WindowFromPoint($point)))}
})
$stats=@{}
foreach($target in @(@{name='host';state=$parentState},@{name='child';state=$childState})) {
  $r=$target.state.rect
  $bitmap=New-Object System.Drawing.Bitmap $r.width,$r.height
  $graphics=[System.Drawing.Graphics]::FromImage($bitmap)
  try {
    $graphics.CopyFromScreen($r.x,$r.y,0,0,$bitmap.Size,[System.Drawing.CopyPixelOperation]::SourceCopy)
    $bitmap.Save(($env:SIGNAL_PAINT_PREFIX+'-'+$target.name+'.png'),[System.Drawing.Imaging.ImageFormat]::Png)
    $colors=@{};[int]$dark=0;[int]$sampled=0
    for($y=8;$y -lt $r.height-8;$y+=4){for($x=8;$x -lt $r.width-8;$x+=4){$p=$bitmap.GetPixel($x,$y);$key=$p.ToArgb();$colors[$key]=1;$sampled++;if($p.R -lt 100 -and $p.G -lt 100 -and $p.B -lt 100){$dark++}}}
    $stats[$target.name]=@{distinctColors=$colors.Count;dark=$dark;sampled=$sampled}
  } finally {$graphics.Dispose();$bitmap.Dispose()}
}
@{foreground=$foreground;parent=$parentState;child=$childState;container=$containerState;siblings=$siblings;children=$children;underPoints=$underPoints;stats=$stats} | ConvertTo-Json -Depth 8 -Compress
