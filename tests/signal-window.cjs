'use strict';
// Real isolated Electron processes and Win32 parent/geometry checks. No Signal account.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
const root=path.resolve(__dirname,'..');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const base=path.join(root,'output/signal-window');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),checks=[];
const fixtureRuntime=path.join(output,'runtime');
const focusEvidence={};
const {inputOwnedWindow}=require('./helpers/signal-owned-input.cjs');
let physicalFocus={status:'unverified',verified:false};
function linkRuntime(source,destination){
  fs.mkdirSync(destination,{recursive:true});
  for(const entry of fs.readdirSync(source,{withFileTypes:true})){
    if(source===path.join(root,'runtime/resources')&&entry.name==='app')continue;
    const from=path.join(source,entry.name),to=path.join(destination,entry.name);
    if(entry.isDirectory())linkRuntime(from,to);else fs.linkSync(from,to);
  }
}
let host,child,foreground,presenter;
async function identity(app){return app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0],buf=w.getNativeWindowHandle();return{pid:process.pid,handle:(buf.length===8?buf.readBigUInt64LE():BigInt(buf.readUInt32LE())).toString()};});}
async function launch(name){const env={...process.env,SIGNAL_WINDOW_FIXTURE_PROFILE:path.join(output,name),FREE_REBUILD_DATA_DIR:path.join(output,name,'unexpected-host-entry')};delete env.ELECTRON_RUN_AS_NODE;return pw._electron.launch({executablePath:path.join(fixtureRuntime,'electron.exe'),env,timeout:30000});}
function inspectWindow({handle,pid},{identifyForegroundProcess=false}={}){
  const script=[
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -Name WindowProbe -Namespace SignalTest -UsingNamespace System.Text -MemberDefinition @'",
    '[StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }',
    '[StructLayout(LayoutKind.Sequential)] public struct GuiThread { public uint cbSize, flags; public IntPtr active, focus, capture, menuOwner, moveSize, caret; public Rect caretRect; }',
    '[DllImport("user32.dll",SetLastError=true)] public static extern bool GetGUIThreadInfo(uint thread, ref GuiThread info);',
    '[DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hwnd);',
    '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
    '[DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd,uint flags);',
    '[DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hwnd,StringBuilder text,int length);',
    '[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);',
    '[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);',
    'public static uint FocusProcessId() { var info = new GuiThread { cbSize = (uint)Marshal.SizeOf(typeof(GuiThread)) }; if (!GetGUIThreadInfo(0, ref info)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error()); uint pid = 0; if (info.focus != IntPtr.Zero) GetWindowThreadProcessId(info.focus, out pid); return pid; }',
    "'@",
    '$handle = [IntPtr]::new([long]$env:SIGNAL_FIXTURE_INSPECT_HWND)',
    '[uint32]$windowPid = 0',
    '$thread = [SignalTest.WindowProbe]::GetWindowThreadProcessId($handle, [ref]$windowPid)',
    '$foregroundHandle = [SignalTest.WindowProbe]::GetForegroundWindow()',
    '[uint32]$foregroundPid = 0',
    '[void][SignalTest.WindowProbe]::GetWindowThreadProcessId($foregroundHandle,[ref]$foregroundPid)',
    '$foregroundClass = [Text.StringBuilder]::new(256)',
    '[void][SignalTest.WindowProbe]::GetClassName($foregroundHandle,$foregroundClass,$foregroundClass.Capacity)',
    '$foreground = @{handle=$foregroundHandle.ToInt64().ToString(); pid=$foregroundPid; root=[SignalTest.WindowProbe]::GetAncestor($foregroundHandle,2).ToInt64().ToString(); className=$foregroundClass.ToString()}',
    'if ($env:SIGNAL_FIXTURE_IDENTIFY_FOREGROUND -eq "1" -and $foregroundPid -ne 0) { $foreground.processName = (Get-CimInstance Win32_Process -Filter "ProcessId=$foregroundPid").Name }',
    '$owner=[SignalTest.WindowProbe]::GetParent($handle)',
    "@{pid=$windowPid; thread=$thread; parent=$owner.ToInt64().ToString(); root=[SignalTest.WindowProbe]::GetAncestor($handle,2).ToInt64().ToString(); visible=[SignalTest.WindowProbe]::IsWindowVisible($handle); foreground=$foreground; focusPid=[SignalTest.WindowProbe]::FocusProcessId()} | ConvertTo-Json -Compress"
  ].join('\n');
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{
    env:{...process.env,SIGNAL_FIXTURE_INSPECT_HWND:handle,SIGNAL_FIXTURE_IDENTIFY_FOREGROUND:identifyForegroundProcess?'1':'0'},encoding:'utf8',windowsHide:true,timeout:10000
  });
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr);
  const state=JSON.parse(result.stdout);
  assert.equal(state.pid,pid);
  assert.ok(state.thread>0);
  return state;
}
async function waitForForeground(window, evidenceKey, matches, description, options){
  const deadline=Date.now()+5000;
  do {
    const current=focusEvidence[evidenceKey]=inspectWindow(window,options).foreground;
    if(matches(current))return current;
    await delay(100);
  } while(Date.now()<deadline);
  assert.fail(`Expected ${description} as Win32 foreground, observed ${JSON.stringify(focusEvidence[evidenceKey])}`);
}
function assertIndependentHidden(window){
  const state=inspectWindow(window);
  assert.equal(state.parent,'0');
  assert.equal(state.visible,false);
}
function makeProtocolFixture(){
  const file=path.join(output,'signal-window-protocol-fixture.cjs');
  fs.writeFileSync(file,[
    "const {createInterface}=require('node:readline');",
    'let closeAttempts=0;',
    "const lines=createInterface({input:process.stdin});",
    "lines.on('line',line=>{",
    '  const {requestId,action}=JSON.parse(line);',
    "  if(process.argv[2]==='2')process.exit(7);",
    "  if(action==='visible'){console.log('null');return;}",
    "  if(action!=='close')return;",
    "  if(++closeAttempts===1){console.log(JSON.stringify({requestId,ok:false,uncertain:true,error:'still attached'}));return;}",
    "  console.log(JSON.stringify({requestId,ok:true,result:{closed:true}}));",
    '  lines.close();process.stdin.unref();',
    '});'
  ].join('\n'));
  return file;
}
(async()=>{
  const build=spawnSync(process.execPath,[path.join(root,'scripts/signal/build-window-host.cjs'),path.join(output,'native')],{encoding:'utf8',windowsHide:true});
  assert.equal(build.status,0,build.stderr||build.stdout);
  const {SignalWindowHost}=require('../src/signal-window.cjs');
  linkRuntime(path.join(root,'runtime'),fixtureRuntime);
  const entry=path.join(fixtureRuntime,'resources/app');fs.mkdirSync(entry,{recursive:true});
  fs.writeFileSync(path.join(entry,'package.json'),JSON.stringify({name:'signal-window-fixture',version:'1.0.0',main:'index.cjs'}));
  fs.writeFileSync(path.join(entry,'index.cjs'),'require('+JSON.stringify(path.join(__dirname,'fixtures/signal-native-window.cjs'))+');');
  host=await launch('host');child=await launch('child');await host.firstWindow();await child.firstWindow();
  const parent=await identity(host),guest=await identity(child);
  const executable=path.join(output,'native/SignalWindowHost.exe');
  presenter=new SignalWindowHost({executable,parent});
  await assert.rejects(presenter.attach('wrong',{...guest,pid:parent.pid}),/PID|进程/);checks.push('reject-window-owned-by-another-process');
  const attached=await presenter.attach('account-a',guest);assert.equal(attached.parent,parent.handle);assert.equal(attached.visible,false);checks.push('attach-only-managed-window-and-start-hidden');
  await presenter.bounds('account-a',{x:40,y:60,width:400,height:260});
  const shown=await presenter.visible('account-a',true);assert.equal(shown.visible,true);
  for(const key of ['x','y','width','height'])assert.ok(Math.abs(shown.bounds[key]-{x:40,y:60,width:400,height:260}[key])<=1,JSON.stringify(shown));
  checks.push('real-parent-relative-dip-geometry-and-show');
  const hidden=await presenter.visible('account-a',false);assert.equal(hidden.visible,false);checks.push('hide-keeps-child-process-and-window');
  await assert.rejects(presenter.focus('account-a'),/Cannot focus a hidden client/);
  await presenter.visible('account-a',true);
  const isOtherWindow=window=>window.handle!=='0'&&window.pid>0&&window.pid!==parent.pid&&window.pid!==guest.pid&&window.root!==parent.handle;
  let other=focusEvidence.beforeSkip=inspectWindow(guest).foreground;
  if(!isOtherWindow(other)){
    foreground=await launch('other-foreground');
    await foreground.firstWindow();
    const foregroundWindow=await identity(foreground);
    await foreground.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].focus());
    other=await waitForForeground(guest,'beforeSkip',window=>window.handle===foregroundWindow.handle&&window.pid===foregroundWindow.pid,'the separate Electron fixture');
  }
  await presenter.visible('account-a',false);
  assert.deepEqual(inspectWindow(guest).foreground,other,'Hiding a background child must not activate its host');
  await presenter.visible('account-a',true);
  checks.push('hiding-background-child-does-not-steal-foreground');
  assert.deepEqual(await presenter.focus('account-a'),{focused:false,reason:'host-not-foreground'});
  assert.deepEqual(await presenter.focus('account-a',{pointerOnly:true}),{focused:false,reason:'host-not-foreground'});
  focusEvidence.stateWithForeignForeground=await presenter.focusState();
  assert.deepEqual(focusEvidence.stateWithForeignForeground,{id:null});
  const stillEmbedded=inspectWindow(guest);
  focusEvidence.afterSkip=stillEmbedded.foreground;
  assert.deepEqual(stillEmbedded.foreground,other);
  assert.equal(stillEmbedded.parent,attached.container);
  assert.equal(stillEmbedded.root,parent.handle);
  assert.equal(stillEmbedded.visible,true);
  const afterSkip=await presenter.bounds('account-a',{x:42,y:62,width:380,height:240});
  assert.equal(afterSkip.parent,parent.handle);
  assert.equal(afterSkip.visible,true);
  assert.ok(Math.abs(afterSkip.bounds.width-380)<=1,JSON.stringify(afterSkip));
  checks.push('foreign-foreground-skips-focus-and-keeps-visible-attachment-usable');
  if(foreground){await foreground.close();foreground=null;}
  await host.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows()[0];w.show();w.focus();});
  const isLockScreen=window=>window.processName?.toLowerCase()==='lockapp.exe';
  const focusTarget=await waitForForeground(parent,'beforeFocus',window=>window.root===parent.handle||isLockScreen(window),'the host window or one of its embedded windows',{identifyForegroundProcess:true});
  if(isLockScreen(focusTarget)){
    physicalFocus={status:'blocked',verified:false,reason:'windows-lock-screen',foreground:focusTarget};
  }else{
    assert.deepEqual(await presenter.focus('account-a'),{focused:true});
    const page=await child.firstWindow();await page.waitForFunction(()=>document.hasFocus(),{},{timeout:5000});
    const editor=await page.locator('#draft').boundingBox();assert.ok(editor);
    const point={x:editor.x+editor.width/2,y:editor.y+editor.height/2};
    inputOwnedWindow({parent,child:guest,action:'click',point});
    inputOwnedWindow({parent,child:guest,action:'text',text:'draft remains with child'});
    await page.waitForFunction(()=>document.querySelector('#draft').value==='draft remains with child',{},{timeout:5000});
    physicalFocus={status:'passed',verified:true,foreground:focusTarget};
    checks.push('embedded-child-renderer-has-native-focus-and-editor-remains-usable');
    focusEvidence.beforeHide=inspectWindow(guest);
    assert.equal(focusEvidence.beforeHide.focusPid,guest.pid,'The native child must own keyboard focus before hiding');
    focusEvidence.stateBeforeHide=await presenter.focusState();
    assert.deepEqual(focusEvidence.stateBeforeHide,{id:'account-a'});
    await presenter.visible('account-a',false);
    focusEvidence.afterHide=inspectWindow(guest);
    assert.equal(focusEvidence.afterHide.visible,false);
    assert.equal(focusEvidence.afterHide.focusPid,parent.pid,'Hiding the focused native child must return OS keyboard focus to its host');
    checks.push('hiding-focused-child-returns-native-keyboard-focus-to-host');
    focusEvidence.stateAfterHide=await presenter.focusState();
    assert.deepEqual(focusEvidence.stateAfterHide,{id:null});
    checks.push('reports-only-the-visible-embedded-account-with-native-keyboard-focus');
    await presenter.visible('account-a',true);
    inputOwnedWindow({parent,child:guest,action:'host-click',point:{x:5,y:5}});
    assert.equal(inspectWindow(guest).focusPid,parent.pid);
    assert.deepEqual(await presenter.focus('account-a',{pointerOnly:true}),{focused:false,reason:'pointer-not-in-client'});
    assert.equal(inspectWindow(guest).focusPid,parent.pid,'A late pointer intent must not steal focus from the host');
    checks.push('pointer-focus-rejects-host-toolbar-pointer-and-preserves-host-focus');
    inputOwnedWindow({parent,child:guest,action:'click',point});
    assert.deepEqual(await presenter.focus('account-a',{pointerOnly:true}),{focused:true});
    assert.equal(inspectWindow(guest).focusPid,guest.pid);
    inputOwnedWindow({parent,child:guest,action:'text',text:'Z'});
    await page.waitForFunction(()=>document.querySelector('#draft').value.includes('Z'),{},{timeout:5000});
    assert.equal((await page.locator('#draft').inputValue()).replace('Z',''),'draft remains with child');
    checks.push('native-pointer-focus-allows-owned-child-click-and-real-system-keyboard-input');
  }
  const detached=await presenter.detach('account-a');assert.equal(detached.parent,'0');assert.equal(detached.visible,false);checks.push('detach-restores-independent-window-without-killing-child');
  await presenter.attach('account-a',guest);
  await child.evaluate(()=>globalThis.replaceSignalFixtureWindow());
  const replacement=await identity(child);
  assert.notEqual(replacement.handle,guest.handle);
  assert.equal(replacement.pid,guest.pid);
  assert.deepEqual(await presenter.focusState(),{id:null});
  assert.equal((await presenter.detach('account-a')).destroyed,true);
  assert.equal((await presenter.attach('account-a',replacement)).parent,parent.handle);
  checks.push('destroyed-window-record-cleared-and-same-account-hwnd-reattached');
  await presenter.visible('account-a',true);
  await presenter.close();presenter=null;
  assertIndependentHidden(replacement);
  assert.equal(child.process().exitCode,null);checks.push('presenter-close-restores-window-and-preserves-client');

  const failures=[];
  presenter=new SignalWindowHost({executable,parent,onFailure:error=>failures.push(error)});
  await presenter.attach('account-a',replacement);
  const marker=path.join(output,'signal-fixture-main-thread-blocked');
  const stalled=child.evaluate(({BrowserWindow},file)=>{
    process.getBuiltinModule('node:fs').writeFileSync(file,'blocked');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,6500);
    BrowserWindow.getAllWindows()[0].showInactive();
  },marker);
  const markerDeadline=Date.now()+3000;
  while(!fs.existsSync(marker)&&Date.now()<markerDeadline)await delay(15);
  assert.ok(fs.existsSync(marker),'Signal fixture main thread did not enter its bounded wait');
  const started=performance.now();
  assert.equal((await presenter.visible('account-a',true)).containerVisible,true);
  const resized=await presenter.bounds('account-a',{x:18,y:24,width:320,height:220});
  assert.ok(Math.abs(resized.bounds.width-320)<=1);
  const gated=await presenter.visible('account-a',false);
  assert.equal(gated.isolated,true);
  assert.equal(gated.parked,true);
  assert.ok(performance.now()-started<5000,'Window isolation must complete before the stalled client responds');
  await stalled;
  const late=inspectWindow(replacement);
  assert.notEqual(late.root,parent.handle);
  assert.notEqual(late.root,'0');
  assert.equal(late.parent,gated.container);
  assert.equal(late.visible,false);
  assert.notEqual(late.focusPid,replacement.pid);
  await presenter.close();presenter=null;
  assert.equal(failures.length,0);
  assertIndependentHidden(replacement);
  checks.push('blocked-client-isolated-without-waiting-and-its-late-show-cannot-escape-the-hidden-container');

  presenter=new SignalWindowHost({executable,parent});
  await presenter.attach('account-a',replacement);
  await presenter.visible('account-a',true);
  presenter.child.stdin.end();
  assert.equal((await presenter.exit).code,0);
  assertIndependentHidden(replacement);
  await presenter.close();presenter=null;
  checks.push('helper-stdin-eof-restores-and-hides-the-native-window');

  const protocolFixture=makeProtocolFixture();
  const protocolFailures=[];
  presenter=new SignalWindowHost({executable:process.execPath,parent:{handle:protocolFixture,pid:1},onFailure:error=>protocolFailures.push(error)});
  await Promise.all([
    assert.rejects(presenter.visible('account-a',true),/格式/),
    assert.rejects(presenter.bounds('account-a',{x:1,y:1,width:10,height:10}),/格式/)
  ]);
  assert.equal(protocolFailures.length,1);
  await assert.rejects(presenter.close(),/still attached/);
  assert.equal(presenter.child.exitCode,null);
  await presenter.close();presenter=null;
  assert.equal(protocolFailures.length,1);
  checks.push('malformed-helper-response-rejects-pending-requests-and-close-is-retryable');

  const exitFailures=[];
  presenter=new SignalWindowHost({executable:process.execPath,parent:{handle:protocolFixture,pid:2},onFailure:error=>exitFailures.push(error)});
  await assert.rejects(presenter.visible('account-a',true),/退出.*7/);
  await assert.rejects(presenter.visible('account-a',false),/退出.*7/);
  await assert.rejects(presenter.close(),/退出.*7/);
  presenter=null;
  assert.equal(exitFailures.length,1);
  checks.push('unexpected-helper-exit-is-reported-once-and-closes-with-an-error');
  const result={passed:physicalFocus.verified,status:physicalFocus.status,functionalChecksPassed:true,checks,physicalFocus,focusEvidence,realDataTouched:false,realSignalClient:false};
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify({...result,output}));
  if(!result.passed)process.exitCode=2;
})().catch(error=>{fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed:false,status:'failed',functionalChecksPassed:false,checks,physicalFocus,focusEvidence,error:error.stack},null,2));console.error(error);process.exitCode=1;}).finally(async()=>{
  if(presenter)await presenter.close().catch(error=>{console.error(error);process.exitCode=1;});
  if(foreground)await foreground.close();
  if(child)await child.close();if(host)await host.close();
});
