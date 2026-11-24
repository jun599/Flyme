'use strict';
// System input for isolated Signal fixtures only. Never activates a window.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

function inputOwnedWindow({ parent, child, action, point, text = '' }) {
  assert.ok(['click', 'host-click', 'key-f', 'text'].includes(action));
  for (const window of [parent, child]) {
    assert.match(window.handle, /^[1-9][0-9]*$/);
    assert.ok(Number.isSafeInteger(window.pid) && window.pid > 0);
  }
  assert.ok(typeof text === 'string' && text.length <= 120 && !/[\x00-\x1f\x7f]/.test(text));
  if (action === 'text') assert.ok(text.length > 0);
  if (point) assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y));
  const script = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -Name OwnedInput -Namespace SignalFixture -MemberDefinition @'",
    '[StructLayout(LayoutKind.Sequential)] public struct Point {public int X,Y;}',
    '[StructLayout(LayoutKind.Sequential)] public struct Rect {public int left,top,right,bottom;}',
    '[StructLayout(LayoutKind.Sequential)] public struct Gui {public uint size,flags;public IntPtr active,focus,capture,menu,move,caret;public Rect rect;}',
    '[StructLayout(LayoutKind.Sequential)] public struct Mouse {public int dx,dy;public uint data,flags,time;public UIntPtr extra;}',
    '[StructLayout(LayoutKind.Sequential)] public struct Key {public ushort vk,scan;public uint flags,time;public UIntPtr extra;}',
    '[StructLayout(LayoutKind.Explicit,Size=40)] public struct Input {[FieldOffset(0)]public uint type;[FieldOffset(8)]public Mouse mouse;[FieldOffset(8)]public Key key;}',
    '[DllImport("user32.dll")] public static extern bool GetCursorPos(out Point p);',
    '[DllImport("user32.dll",SetLastError=true)] public static extern bool SetCursorPos(int x,int y);',
    '[DllImport("user32.dll",SetLastError=true)] public static extern bool ClientToScreen(IntPtr h,ref Point p);',
    '[DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);',
    '[DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point p);',
    '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
    '[DllImport("user32.dll")] public static extern bool IsChild(IntPtr parent,IntPtr h);',
    '[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);',
    '[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);',
    '[DllImport("user32.dll",SetLastError=true)] public static extern bool GetGUIThreadInfo(uint thread,ref Gui value);',
    '[DllImport("user32.dll",SetLastError=true)] public static extern uint SendInput(uint count,Input[] inputs,int size);',
    'static uint Owner(IntPtr h){uint pid;GetWindowThreadProcessId(h,out pid);return pid;}',
    'static bool Belongs(IntPtr parent,IntPtr h){return parent==h||IsChild(parent,h);}',
    'static void Check(bool success,string operation){if(!success)throw new InvalidOperationException(operation);}',
    'public static object Run(long parentValue,uint parentPid,long childValue,uint childPid,string action,bool hasPoint,double x,double y,string text){',
    'var parent=new IntPtr(parentValue);var child=new IntPtr(childValue);',
    'Check(Owner(parent)==parentPid&&Owner(child)==childPid,"Fixture HWND ownership changed");',
    'Check(IsChild(parent,child)&&IsWindowVisible(child),"Fixture child is not visibly embedded");',
    'Check(Belongs(parent,GetForegroundWindow()),"Fixture host must already be foreground; input refused");',
    'Input[] inputs;',
    'if(action=="click"||action=="host-click"){var target=action=="host-click"?parent:child;Point point;if(hasPoint){double scale=GetDpiForWindow(target)/96.0;point=new Point{X=(int)Math.Round(x*scale),Y=(int)Math.Round(y*scale)};Check(ClientToScreen(target,ref point),"Cannot map fixture input point");}else{Check(GetCursorPos(out point),"Cannot read fixture pointer");}',
    'var hit=WindowFromPoint(point);Check(Belongs(target,hit)&&(action!="host-click"||Owner(hit)==parentPid),"Pointer target is not the owned fixture region; input refused");',
    'Check(SetCursorPos(point.X,point.Y),"Cannot move pointer within owned child");inputs=new Input[2];inputs[0].mouse.flags=2;inputs[1].mouse.flags=4;',
    '}else{var info=new Gui{size=(uint)Marshal.SizeOf(typeof(Gui))};Check(GetGUIThreadInfo(0,ref info),"Cannot read fixture focus");Check(Belongs(child,info.focus),"Keyboard focus is not in the owned child; input refused");',
    'if(action=="key-f"){inputs=new Input[2];inputs[0].type=1;inputs[0].key.vk=0x46;inputs[1].type=1;inputs[1].key.vk=0x46;inputs[1].key.flags=2;}',
    'else{inputs=new Input[text.Length*2];for(int i=0;i<text.Length;i++){inputs[i*2].type=1;inputs[i*2].key.scan=text[i];inputs[i*2].key.flags=4;inputs[i*2+1].type=1;inputs[i*2+1].key.scan=text[i];inputs[i*2+1].key.flags=6;}}}',
    'Check(Belongs(parent,GetForegroundWindow()),"Foreground changed before input; refused");',
    'Check(SendInput((uint)inputs.Length,inputs,40)==inputs.Length,"Owned fixture SendInput failed");return new {sent=true,inputCount=inputs.Length};}',
    "'@",
    '[SignalFixture.OwnedInput]::Run([long]$env:SIGNAL_INPUT_PARENT,[uint32]$env:SIGNAL_INPUT_PARENT_PID,[long]$env:SIGNAL_INPUT_CHILD,[uint32]$env:SIGNAL_INPUT_CHILD_PID,$env:SIGNAL_INPUT_ACTION,($env:SIGNAL_INPUT_HAS_POINT -eq "1"),[double]$env:SIGNAL_INPUT_X,[double]$env:SIGNAL_INPUT_Y,$env:SIGNAL_INPUT_TEXT) | ConvertTo-Json -Compress'
  ].join('\n');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    env: { ...process.env, SIGNAL_INPUT_PARENT: parent.handle, SIGNAL_INPUT_PARENT_PID: String(parent.pid), SIGNAL_INPUT_CHILD: child.handle, SIGNAL_INPUT_CHILD_PID: String(child.pid), SIGNAL_INPUT_ACTION: action, SIGNAL_INPUT_HAS_POINT: point ? '1' : '0', SIGNAL_INPUT_X: String(point?.x || 0), SIGNAL_INPUT_Y: String(point?.y || 0), SIGNAL_INPUT_TEXT: text },
    encoding: 'utf8', windowsHide: true, timeout: 10000
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
module.exports = { inputOwnedWindow };
