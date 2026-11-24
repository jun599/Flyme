'use strict';
// Interactive physical-input regression. No fill(), DOM value assignment or
// CDP keyboard injection: an external Computer Use operator clicks and types.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { build } = require('../scripts/signal/build-window-host.cjs');
const { SignalWindowHost } = require('../src/signal-window.cjs');
let playwright;
try { playwright = require('playwright'); }
catch { playwright = require(process.env.FREE_PLAYWRIGHT_PATH || 'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'); }
const root = path.resolve(__dirname, '..');
const base = path.join(root, 'output/signal-input');
fs.mkdirSync(base, { recursive: true });
const output = fs.mkdtempSync(path.join(base, 'run-'));
const evidence = { output, kind: 'native-input-diagnostic', realDataTouched: false, realSignalClient: false, snapshots: [], checks: [], interventions: [] };
let host, child, presenter, input, watchdog;
function save() { fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(evidence, null, 2)); }
function linkRuntime(source, destination) {
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (path.basename(source) === 'resources' && entry.name === 'app') continue;
    const from = path.join(source, entry.name), to = path.join(destination, entry.name);
    if (entry.isDirectory()) linkRuntime(from, to); else fs.linkSync(from, to);
  }
}
async function launch(role, source) {
  const runtime = path.join(output, role + '-runtime');
  linkRuntime(source, runtime);
  const entry = path.join(runtime, 'resources/app');
  fs.mkdirSync(entry, { recursive: true });
  fs.writeFileSync(path.join(entry, 'package.json'), JSON.stringify({ name: 'signal-input-fixture', version: '1.0.0', main: 'index.cjs' }));
  fs.writeFileSync(path.join(entry, 'index.cjs'), 'require(' + JSON.stringify(require.resolve('./fixtures/signal-input-window.cjs')) + ');');
  const env = { ...process.env, SIGNAL_INPUT_ROLE: role, SIGNAL_INPUT_PROFILE: path.join(output, role + '-profile') };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await playwright._electron.launch({ executablePath: path.join(runtime, 'electron.exe'), env, timeout: 30000 });
  await app.firstWindow();
  return app;
}
async function identity(app) {
  return app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0], bytes = w.getNativeWindowHandle();
    return { pid: process.pid, handle: (bytes.length === 8 ? bytes.readBigUInt64LE() : BigInt(bytes.readUInt32LE())).toString(), electron: process.versions.electron };
  });
}
function nativeState() {
  const script = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -Name Probe -Namespace SignalInput -UsingNamespace System.Text -MemberDefinition @'",
    '[StructLayout(LayoutKind.Sequential)] public struct Rect {public int left,top,right,bottom;}',
    '[StructLayout(LayoutKind.Sequential)] public struct Gui {public uint size,flags; public IntPtr active,focus,capture,menu,move,caret; public Rect rect;}',
    '[DllImport("user32.dll",SetLastError=true)] public static extern bool GetGUIThreadInfo(uint thread,ref Gui value);',
    '[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);',
    '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
    '[DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hwnd);',
    '[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);',
    '[DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hwnd,StringBuilder text,int size);',
    'public static object Focus(uint thread) {var info=new Gui {size=(uint)Marshal.SizeOf(typeof(Gui))}; if(!GetGUIThreadInfo(thread,ref info)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error()); uint pid;GetWindowThreadProcessId(info.focus,out pid);var text=new StringBuilder(256);GetClassName(info.focus,text,256);return new {handle=info.focus.ToInt64().ToString(),pid,active=info.active.ToInt64().ToString(),className=text.ToString()};}',
    "'@",
    '$items=@(foreach($raw in ($env:SIGNAL_INPUT_HANDLES -split ",")){ $h=[IntPtr]::new([long]$raw); [uint32]$owner=0; $thread=[SignalInput.Probe]::GetWindowThreadProcessId($h,[ref]$owner); @{handle=$raw;pid=$owner;thread=$thread;parent=[SignalInput.Probe]::GetParent($h).ToInt64().ToString();visible=[SignalInput.Probe]::IsWindowVisible($h);focus=[SignalInput.Probe]::Focus($thread)} })',
    '$fg=[SignalInput.Probe]::GetForegroundWindow();[uint32]$fgPid=0;[void][SignalInput.Probe]::GetWindowThreadProcessId($fg,[ref]$fgPid)',
    '@{windows=$items;foreground=@{handle=$fg.ToInt64().ToString();pid=$fgPid};focus=[SignalInput.Probe]::Focus(0)}|ConvertTo-Json -Compress -Depth 6'
  ].join('\n');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    env: { ...process.env, SIGNAL_INPUT_HANDLES: [evidence.host.handle, evidence.child.handle].join(',') }, encoding: 'utf8', windowsHide: true, timeout: 10000
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
async function rendererState(app) {
  const page = await app.firstWindow();
  return {
    main: await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return { focused: w.isFocused(), contentsFocused: w.webContents.isFocused(), events: globalThis.inputWindowEvents }; }),
    dom: await page.evaluate(() => {
      const value=document.querySelector('#draft').value;
      return {hasFocus:document.hasFocus(),active:document.activeElement?.id,valueLength:value.length,testText:['','f','ff','host1','child1'].includes(value)?value:undefined,visibility:document.visibilityState,events:window.inputEvents};
    })
  };
}
async function snapshot(label) {
  const value = { label, time: Date.now(), native: nativeState(), helper: await presenter.focusState(), host: await rendererState(host), child: await rendererState(child) };
  evidence.snapshots.push(value); save();
  const role = pid => pid === evidence.host.pid ? 'host' : pid === evidence.child.pid ? 'child' : 'other';
  console.log(JSON.stringify({ label, foregroundRole: role(value.native.foreground.pid), focusRole: role(value.native.focus.pid), helper: value.helper, host: value.host.dom, child: value.child.dom }));
  return value;
}
async function cleanup() {
  clearTimeout(watchdog);
  input?.close();
  if (presenter) { const value = presenter; presenter = null; await value.close(); }
  if (child) { const value = child; child = null; await value.close(); }
  if (host) { const value = host; host = null; await value.close(); }
}
async function command(line) {
  const [action, ...words] = line.trim().split(/\s+/);
  if (action === 'show') await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].showInactive());
  else if (action === 'native-focus') { evidence.interventions.push(action); await presenter.focus('child'); }
  else if (action === 'renderer-focus') { evidence.interventions.push(action); await child.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.focus()); }
  else if (action === 'hide-show') {
    await presenter.visible('child', false);
    await child.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide());
    await presenter.visible('child', true);
    await child.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].showInactive());
  } else if (action === 'finish') { evidence.passed = evidence.checks.length > 0 && !evidence.errors?.length && evidence.interventions.length === 0; save(); if (!evidence.passed) process.exitCode = 1; await cleanup(); return; }
  else if (!['snapshot', 'verify-child'].includes(action)) throw new Error('Unknown fixture command');
  const state = await snapshot(words[0] || action);
  if (action === 'verify-child') {
    assert.equal(await (await child.firstWindow()).evaluate(expected=>document.querySelector('#draft').value===expected,words[0]),true,'Child contains the expected test text');
    assert.equal(state.child.dom.active, 'draft');
    assert.equal(state.child.dom.hasFocus, true);
    assert.equal(state.native.focus.pid, evidence.child.pid);
    assert.ok(state.child.dom.events.some(event => event.type === 'pointerdown' && event.trusted));
    assert.ok(state.child.dom.events.some(event => event.type === 'keydown' && event.trusted));
    evidence.checks.push('physical-click-and-keyboard-input-' + words[0]); save();
  }
}
(async () => {
  const helper = build(path.join(output, 'native'));
  host = await launch('host', path.join(root, 'runtime'));
  const signal = JSON.parse(fs.readFileSync(path.join(root, 'runtime/signal/runtime.json'), 'utf8'));
  child = await launch('child', path.dirname(signal.executable));
  evidence.host = await identity(host); evidence.child = await identity(child);
  presenter = new SignalWindowHost({ executable: helper, parent: evidence.host });
  await presenter.attach('child', evidence.child);
  await presenter.bounds('child', { x: 30, y: 110, width: 720, height: 360 });
  await presenter.visible('child', true);
  await child.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].showInactive());
  await snapshot('ready-hidden-host');
  console.log(JSON.stringify({ ready: true, output, commands: ['show', 'snapshot LABEL', 'verify-child EXPECTED_TEXT', 'native-focus', 'renderer-focus', 'hide-show', 'finish'] }));
  input = createInterface({ input: process.stdin });
  let task = Promise.resolve();
  input.on('line', line => { task = task.then(() => command(line)).catch(error => { evidence.errors ||= []; evidence.errors.push(error.stack); save(); console.error(error); }); });
  watchdog = setTimeout(() => { evidence.error = 'Physical input fixture timed out'; save(); cleanup().catch(console.error); process.exitCode = 1; }, 15 * 60 * 1000);
})().catch(async error => { evidence.error = error.stack; save(); console.error(error); process.exitCode = 1; await cleanup(); });
