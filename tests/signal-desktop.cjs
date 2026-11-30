'use strict';

// Real source host and verified managed Signal build. No account linking or messages.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { readSignalRuntime } = require('../src/signal-runtime.cjs');

const root = path.resolve(__dirname, '..');
const digest = value => createHash('sha256').update(value).digest('hex');
const startupTimeout = 150000;
const checks = [];
const observed = {};
let physicalFocus = { status: 'unverified', verified: false };
let output;
let host;
let fixture;
let hostPid;
let hostExitedAt;
let quitRequested = false;
const ownedProcesses = new Map();

function hashSource(directory) {
  const files = fs.readdirSync(path.join(directory, 'src'), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(directory, path.join(entry.parentPath, entry.name)));
  return Object.fromEntries([...files, 'package.json', 'package-lock.json'].sort().map(name =>
    [name.replaceAll('\\', '/'), digest(fs.readFileSync(path.join(directory, name)))]));
}

function linkRuntime(source, target, sourceRuntime) {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (source === sourceRuntime && entry.name === 'signal') continue;
    if (source === path.join(sourceRuntime, 'resources') && ['app', 'app.asar'].includes(entry.name)) continue;
    const from = path.join(source, entry.name), to = path.join(target, entry.name);
    if (entry.isDirectory()) linkRuntime(from, to, sourceRuntime);
    else fs.linkSync(from, to);
  }
}

function prepare(manifestFile) {
  const verified = readSignalRuntime(root, manifestFile);
  assert.equal(verified.available, true, verified.reason);
  const signal = verified.runtime;
  const bundle = fs.readFileSync(path.join(signal.cwd, 'bundles/main.js'));
  assert.ok(bundle.includes('FLYME_SIGNAL_DATA_DIR') && bundle.includes('FLYME_SIGNAL_TOKEN'),
    'The verified manifest must point to the managed Signal source build');

  const base = path.join(root, 'output', 'signal-desktop');
  fs.mkdirSync(base, { recursive: true });
  output = fs.mkdtempSync(path.join(base, 'run-'));
  const source = path.join(output, 'host-source');
  const data = path.join(output, 'host-profile');
  fs.mkdirSync(source);
  fs.mkdirSync(data);
  const expected = hashSource(root);
  fs.cpSync(path.join(root, 'src'), path.join(source, 'src'), { recursive: true });
  for (const name of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(root, name), path.join(source, name));
  assert.deepEqual(hashSource(source), expected, 'Host source snapshot differs from the current checkout');
  fs.writeFileSync(path.join(output, 'host-source-sha256.json'), JSON.stringify(expected, null, 2));
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(source, 'node_modules'), 'junction');
  const runtime = path.join(output, 'host-electron');
  const sourceRuntime = path.join(root, 'runtime');
  linkRuntime(sourceRuntime, runtime, sourceRuntime);
  const isolatedManifest = path.join(source, 'runtime', 'signal', 'runtime.json');
  fs.mkdirSync(path.dirname(isolatedManifest), { recursive: true });
  fs.copyFileSync(manifestFile, isolatedManifest);
  assert.deepEqual(readSignalRuntime(source).runtime, signal);
  fs.writeFileSync(path.join(output, 'signal-build-sha256.json'), JSON.stringify({
    manifest: digest(fs.readFileSync(isolatedManifest)),
    executable: digest(fs.readFileSync(signal.executable)), windowHost: digest(fs.readFileSync(signal.windowHost)),
    upstreamVersion: signal.version, upstreamCommit: signal.commit
  }, null, 2));
  return { executable: path.join(runtime, 'electron.exe'), source, data, signal };
}

function runPowerShell(script, env = {}) {
  script = '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)' + '\n$ProgressPreference = "SilentlyContinue"\n' + script;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    env: { ...process.env, ...env }, encoding: 'utf8', windowsHide: true, timeout: 12000
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function nativeState(parent, { identifyForegroundProcess = false, knownHandles = [] } = {}) {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -Name DesktopProbe -Namespace SignalAcceptance -MemberDefinition @'",
    '[StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }',
    '[StructLayout(LayoutKind.Sequential)] public struct Point { public int X,Y; }',
    '[StructLayout(LayoutKind.Sequential)] public struct GuiThread { public uint cbSize, flags; public IntPtr active, focus, capture, menuOwner, moveSize, caret; public Rect caretRect; }',
    '[DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);',
    '[DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hwnd, uint command);',
    '[DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hwnd);',
    '[DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr hwnd);',
    '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
    '[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);',
    '[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);',
    '[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);',
    '[DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);',
    '[DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr hwnd, ref Point point);',
    '[DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(uint thread, ref GuiThread info);',
    'public static uint FocusProcessId() { var info = new GuiThread { cbSize = (uint)Marshal.SizeOf(typeof(GuiThread)) }; uint pid = 0; if (GetGUIThreadInfo(0, ref info) && info.focus != IntPtr.Zero) GetWindowThreadProcessId(info.focus, out pid); return pid; }',
    "'@",
    'if ([SignalAcceptance.DesktopProbe]::SetThreadDpiAwarenessContext([IntPtr]::new(-4)) -eq [IntPtr]::Zero) { throw "Cannot set DPI probe context" }',
    '$parent = [IntPtr]::new([long]$env:SIGNAL_ACCEPTANCE_HWND)',
    '$hostPid = [uint32]$env:SIGNAL_ACCEPTANCE_PID',
    '$scale = [SignalAcceptance.DesktopProbe]::GetDpiForWindow($parent) / 96.0',
    'if ($scale -le 0) { throw "Host window is gone" }',
    '$children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$hostPid" | Select-Object ProcessId,Name,ExecutablePath)',
    '$windows = @(for ($gate = [SignalAcceptance.DesktopProbe]::GetWindow($parent, 5); $gate -ne [IntPtr]::Zero; $gate = [SignalAcceptance.DesktopProbe]::GetWindow($gate, 2)) {',
    ' for ($h = [SignalAcceptance.DesktopProbe]::GetWindow($gate, 5); $h -ne [IntPtr]::Zero; $h = [SignalAcceptance.DesktopProbe]::GetWindow($h, 2)) {',
    '  [uint32]$owner = 0',
    '  $null = [SignalAcceptance.DesktopProbe]::GetWindowThreadProcessId($h, [ref]$owner)',
    '  if ($owner -eq 0 -or $owner -eq $hostPid) { continue }',
    '  $rect = New-Object SignalAcceptance.DesktopProbe+Rect',
    '  $point = New-Object SignalAcceptance.DesktopProbe+Point',
    '  if (-not [SignalAcceptance.DesktopProbe]::GetWindowRect($h,[ref]$rect)) { continue }',
    '  $point.X = $rect.Left; $point.Y = $rect.Top',
    '  if (-not [SignalAcceptance.DesktopProbe]::ScreenToClient($parent,[ref]$point)) { throw "Host coordinates unavailable" }',
    '  @{pid=$owner; handle=$h.ToInt64().ToString(); visible=[SignalAcceptance.DesktopProbe]::IsWindowVisible($h); bounds=@{x=$point.X/$scale; y=$point.Y/$scale; width=($rect.Right-$rect.Left)/$scale; height=($rect.Bottom-$rect.Top)/$scale}}',
    '}})',
    '$tracked = @(foreach ($raw in ($env:SIGNAL_ACCEPTANCE_KNOWN_HANDLES -split ",")) {',
    '  if (!$raw) { continue }',
    '  $h = [IntPtr]::new([long]$raw); [uint32]$pidClient=0; [uint32]$pidGate=0; [uint32]$pidRoot=0',
    '  $gate=[SignalAcceptance.DesktopProbe]::GetParent($h); $root=[SignalAcceptance.DesktopProbe]::GetParent($gate)',
    '  [void][SignalAcceptance.DesktopProbe]::GetWindowThreadProcessId($h,[ref]$pidClient)',
    '  [void][SignalAcceptance.DesktopProbe]::GetWindowThreadProcessId($gate,[ref]$pidGate)',
    '  [void][SignalAcceptance.DesktopProbe]::GetWindowThreadProcessId($root,[ref]$pidRoot)',
    '  $parked=$root -ne $parent -and $pidGate -gt 0 -and $pidRoot -eq $pidGate -and ![SignalAcceptance.DesktopProbe]::IsWindowVisible($root) -and ![SignalAcceptance.DesktopProbe]::IsWindowEnabled($gate)',
    '  @{pid=$pidClient;handle=$raw;parked=$parked;visible=[SignalAcceptance.DesktopProbe]::IsWindowVisible($h)}',
    '})',
    '$foregroundHandle = [SignalAcceptance.DesktopProbe]::GetForegroundWindow()',
    '[uint32]$foregroundPid = 0',
    '[void][SignalAcceptance.DesktopProbe]::GetWindowThreadProcessId($foregroundHandle,[ref]$foregroundPid)',
    '$foreground = @{handle=$foregroundHandle.ToInt64().ToString(); pid=$foregroundPid}',
    'if ($env:SIGNAL_ACCEPTANCE_IDENTIFY_FOREGROUND -eq "1" -and $foregroundPid -ne 0) { $foreground.processName = (Get-CimInstance Win32_Process -Filter "ProcessId=$foregroundPid").Name }',
    '$focusPid = [SignalAcceptance.DesktopProbe]::FocusProcessId()',
    '@{processes=$children; windows=$windows; tracked=$tracked; foreground=$foreground; focusPid=$focusPid; dpi=[int]($scale*96)} | ConvertTo-Json -Compress -Depth 5'
  ].join('\n');
  return runPowerShell(script, {
    SIGNAL_ACCEPTANCE_PID: String(parent.pid),
    SIGNAL_ACCEPTANCE_HWND: parent.handle,
    SIGNAL_ACCEPTANCE_KNOWN_HANDLES: knownHandles.join(','),
    SIGNAL_ACCEPTANCE_IDENTIFY_FOREGROUND: identifyForegroundProcess ? '1' : '0'
  });
}

// Close only the common dialog owned by this isolated host, after sampling both
// the dialog and its embedded Signal window in the same Win32 probe.
function cancelIsolatedSaveDialog(parent, child) {
  return runPowerShell(`
    $ErrorActionPreference = 'Stop'
    Add-Type -Name SaveDialog -Namespace SignalAcceptance -MemberDefinition @'
      [DllImport("user32.dll")] public static extern IntPtr GetLastActivePopup(IntPtr owner);
      [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr window, uint command);
      [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
      [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr window, System.Text.StringBuilder name, int length);
      [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
      [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
'@
    $owner = [IntPtr]::new([long]$env:SIGNAL_DIALOG_OWNER)
    $popup = [SignalAcceptance.SaveDialog]::GetLastActivePopup($owner)
    $name = New-Object System.Text.StringBuilder 64
    [uint32]$dialogPid = 0
    [void][SignalAcceptance.SaveDialog]::GetWindowThreadProcessId($popup, [ref]$dialogPid)
    [void][SignalAcceptance.SaveDialog]::GetClassName($popup, $name, $name.Capacity)
    if ($dialogPid -ne [uint32]$env:SIGNAL_DIALOG_PID -or
        [SignalAcceptance.SaveDialog]::GetWindow($popup, 4) -ne $owner -or
        $name.ToString() -ne '#32770' -or ![SignalAcceptance.SaveDialog]::IsWindowVisible($popup)) {
      'null'; return
    }
    $visible = [SignalAcceptance.SaveDialog]::IsWindowVisible([IntPtr]::new([long]$env:SIGNAL_DIALOG_CHILD))
    if (![SignalAcceptance.SaveDialog]::PostMessage($popup, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'Unable to cancel isolated save dialog' }
    @{signalVisible=$visible; dialogClass=$name.ToString()} | ConvertTo-Json -Compress
  `, { SIGNAL_DIALOG_OWNER: parent.handle, SIGNAL_DIALOG_PID: String(parent.pid), SIGNAL_DIALOG_CHILD: child.handle });
}

function currentOwnedProcesses() {
  const executableByRole = { host: fixture.executable, signal: fixture.signal.executable, helper: fixture.signal.windowHost };
  const aliasesByRole = Object.fromEntries(Object.entries(executableByRole).map(([role, file]) => [role, pathAliases(file)]));
  const rows = runPowerShell([
    "$ErrorActionPreference = 'Stop'",
    '$wanted = ConvertFrom-Json $env:SIGNAL_ACCEPTANCE_EXECUTABLES',
    '$rows = @(foreach ($row in (Get-CimInstance Win32_Process)) {',
    '  if (-not $row.ExecutablePath) { continue }',
    '  $role = $wanted.PSObject.Properties | Where-Object { $_.Value -contains $row.ExecutablePath } | Select-Object -First 1',
    '  if (-not $role -and $row.ProcessId -ne [uint32]$env:SIGNAL_ACCEPTANCE_HOST_PID) { continue }',
    '  try {',
    '    $process = Get-Process -Id $row.ProcessId -ErrorAction Stop',
    '    if ($process.HasExited) { continue }',
    '    $started = $process.StartTime.ToUniversalTime()',
    '    @{pid=$row.ProcessId; parent=$row.ParentProcessId; path=$row.ExecutablePath; role=$role.Name; ticks=$started.Ticks.ToString(); startedAt=([DateTimeOffset]$started).ToUnixTimeMilliseconds()}',
    '  } catch { if (Get-Process -Id $row.ProcessId -ErrorAction SilentlyContinue) { throw } }',
    '})',
    'ConvertTo-Json -InputObject $rows -Compress'
  ].join('\n'), { SIGNAL_ACCEPTANCE_EXECUTABLES: JSON.stringify(aliasesByRole), SIGNAL_ACCEPTANCE_HOST_PID: String(hostPid || 0) });
  const sameIdentity = (a, b) => a.pid === b.pid && a.ticks === b.ticks && samePath(a.path, b.path);
  if (!hostPid) {
    const match = rows.find(row => row.role === 'host');
    if (match) hostPid = match.pid;
  }
  const anchor = ownedProcesses.get(hostPid) ?? rows.find(row => row.role === 'host' && row.pid === hostPid);
  if (!anchor) return [];
  ownedProcesses.set(anchor.pid, anchor);
  const currentHost = rows.find(row => row.pid === anchor.pid);
  const canEstablishParent = currentHost ? sameIdentity(currentHost, anchor) : Number.isFinite(hostExitedAt);
  for (const row of rows) {
    if (!canEstablishParent || !['signal', 'helper'].includes(row.role) || row.startedAt < anchor.startedAt || hostExitedAt && row.startedAt > hostExitedAt) continue;
    if (row.parent === anchor.pid) {
      ownedProcesses.set(row.pid, row);
    }
  }
  return rows.filter(row => {
    const known = ownedProcesses.get(row.pid);
    return known && sameIdentity(row, known);
  });
}

function stopOwnedProcess(target) {
  return runPowerShell([
    "$ErrorActionPreference = 'Stop'",
    '$expected = ConvertFrom-Json $env:SIGNAL_ACCEPTANCE_STOP_PROCESS',
    '$process = Get-Process -Id $expected.pid -ErrorAction SilentlyContinue',
    'if (-not $process -or $process.HasExited) { @{pid=$expected.pid; state="already-exited"} | ConvertTo-Json -Compress; return }',
    '$null = $process.Handle',
    'if ($expected.aliases -notcontains $process.Path -or $process.StartTime.ToUniversalTime().Ticks.ToString() -ne $expected.ticks) {',
    '  @{pid=$expected.pid; state="identity-changed"} | ConvertTo-Json -Compress; return',
    '}',
    '$process.Kill()',
    'if (-not $process.WaitForExit(8000)) { throw "Owned acceptance process did not exit: $($expected.pid)" }',
    '@{pid=$expected.pid; state="terminated"} | ConvertTo-Json -Compress'
  ].join('\n'), { SIGNAL_ACCEPTANCE_STOP_PROCESS: JSON.stringify({ ...target, aliases: pathAliases(target.path) }) });
}

async function cleanupFailedRun() {
  const cleanup = { before: [], forced: [], remaining: [] };
  if (!fixture) return cleanup;
  const persist = () => fs.writeFileSync(path.join(output, 'failure-cleanup.json'), JSON.stringify(cleanup, null, 2));
  try {
    cleanup.before = currentOwnedProcesses();
    persist();
    if (host) {
      // App quit follows the product shutdown path and retains the debugger while it waits.
      void host.evaluate(({ app }) => app.quit()).catch(error => { cleanup.quitError = error.message; });
    }
    try {
      await until('owned processes exit after app quit', () => {
        return currentOwnedProcesses().length === 0 && (ownedProcesses.size > 0 || !host || !!hostExitedAt);
      }, quitRequested ? 15000 : 165000);
    } catch (error) {
      cleanup.gracefulError = error.message;
      persist();
      if (!ownedProcesses.size) throw new Error('Could not establish process ownership for forced cleanup');
      // Stop only the still-matching process identities, in child → helper → host order.
      for (const role of ['signal', 'helper', 'host']) {
        for (const target of currentOwnedProcesses().filter(process => process.role === role)) {
          try { cleanup.forced.push(stopOwnedProcess(target)); }
          catch (error) { cleanup.forced.push({ pid: target.pid, state: 'failed', error: error.message }); }
          persist();
        }
        const remaining = currentOwnedProcesses().filter(process => process.role === role);
        if (remaining.length) throw new Error('Owned ' + role + ' processes still running after cleanup');
      }
    }
  } catch (error) {
    cleanup.error = error.message;
  } finally {
    try { cleanup.remaining = currentOwnedProcesses(); }
    catch (error) { cleanup.probeError = error.message; }
    persist();
  }
  return cleanup;
}

async function until(label, fn, timeout = startupTimeout) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await delay(250);
  }
  throw new Error('Timed out waiting for ' + label);
}

function pathAliases(file) {
  const literal = path.resolve(file);
  try { return [...new Set([literal, fs.realpathSync.native(literal)])]; }
  catch (error) { if (error.code !== 'ENOENT') throw error; return [literal]; }
}
const samePath = (actual, expected) => typeof actual === 'string' &&
  pathAliases(actual).some(actualPath => pathAliases(expected).some(expectedPath => actualPath.toLowerCase() === expectedPath.toLowerCase()));
const browserWindow = app => app.evaluate(({ BrowserWindow }) => {
  const win = BrowserWindow.getAllWindows()[0];
  const bytes = win.getNativeWindowHandle();
  return { pid: process.pid, handle: (bytes.length === 8 ? bytes.readBigUInt64LE() : BigInt(bytes.readUInt32LE())).toString() };
});
const invoke = (page, action, input = {}) => page.evaluate(({action, input}) => free.invoke(action, input), { action, input });
const guestBounds = page => page.locator('#guest-area').evaluate(element => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { x: Math.round(left), y: Math.round(top), width: Math.floor(width), height: Math.floor(height) };
});

async function addAccount(page, platform, name) {
  await page.getByTestId('nav-home').click();
  await page.getByTestId('platform-' + platform).locator('[data-add-platform="' + platform + '"]').click();
  await page.getByTestId('account-name').fill(name);
  await page.getByTestId('account-save').click();
  await page.getByTestId('account-form').waitFor({ state: 'hidden', timeout: startupTimeout });
  return until('selected account ' + name, async () => {
    const state = await invoke(page, 'getState');
    return state.accounts.find(account => account.id === state.selectedId && account.name === name);
  });
}

async function selectAccount(page, account) {
  const tab = page.locator('[data-select-account="' + account.id + '"]');
  if (!await tab.isVisible()) await page.locator('[data-platform-family="' + account.platform + '"]').click();
  await tab.click();
  await until('selected account ' + account.name, async () => (await invoke(page, 'getState')).selectedId === account.id);
}

function observeShutdown(app, pids, file) {
  return app.evaluate(({BrowserWindow}, {pids, file}) => {
    const fs = process.getBuiltinModule('node:fs');
    const win = BrowserWindow.getAllWindows()[0], phases = [];
    const probe = phase => {
      const status = pids.map(pid => {
        try { process.kill(pid, 0); return { pid, state: 'alive' }; }
        catch (error) { return { pid, state: error.code === 'ESRCH' ? 'exited' : error.code }; }
      });
      phases.push({ phase, status });
      fs.writeFileSync(file, JSON.stringify(phases, null, 2));
    };
    win.on('close', () => probe('close'));
    win.once('closed', () => probe('closed'));
  }, { pids, file });
}

async function observeViewTraffic(app, page) {
  await app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    const send = contents.send;
    const counts = { state: 0, view: 0 };
    const traffic = globalThis.signalAcceptanceTraffic = { counts, latestNative: {}, viewErrors: {}, appError: null };
    contents.send = function(channel, ...args) {
      if (channel === 'free:state') counts.state++;
      if (channel === 'free:view') {
        counts.view++;
        const view = args[0];
        if (view?.accountId && typeof view.error === 'string' && view.error) {
          traffic.viewErrors[view.accountId] = view.error.slice(0, 2000);
        }
        if (view?.kind === 'native') {
          traffic.latestNative[view.accountId] = {
            generation: view.viewId, loading: view.loading, status: view.signal?.status,
            linked: view.signal?.linked, error: view.error, hasConversation: !!view.conversationId
          };
        }
      }
      const notice = args[0];
      if (channel === 'free:notice' && notice?.type === 'app-error' && typeof notice.error === 'string') {
        traffic.appError = notice.error.slice(0, 2000);
      }
      return send.call(this, channel, ...args);
    };
  });
  await page.evaluate(() => {
    const toast = document.querySelector('#toast');
    const recordErrorToast = () => {
      if (!toast.hidden && toast.classList.contains('error')) {
        window.signalAcceptanceErrorToast = toast.textContent.slice(0, 2000);
      }
    };
    new MutationObserver(recordErrorToast).observe(toast, { attributes: true, childList: true, subtree: true, characterData: true });
    recordErrorToast();
  });
  return {
    counts: () => app.evaluate(() => ({ ...globalThis.signalAcceptanceTraffic.counts })),
    snapshot: () => app.evaluate(() => globalThis.signalAcceptanceTraffic),
    rendererErrors: () => page.evaluate(() => {
      const viewError = document.querySelector('#view-error');
      return {
        viewError: viewError.hidden ? null : viewError.textContent,
        lastErrorToast: window.signalAcceptanceErrorToast ?? null
      };
    })
  };
}

async function assertQuietWorkspace(readTraffic) {
  let previous = await readTraffic();
  const same = (a, b) => a.state === b.state && a.view === b.view;
  const idle = observed.idle = { lastWarmup: previous, samples: [] };
  await until('initial Signal reports to settle', async () => {
    await delay(350);
    const next = await readTraffic();
    const settled = same(previous, next);
    idle.lastWarmup = previous = next;
    return settled;
  }, 12000);
  idle.samples.push(previous);
  for (let i = 0; i < 2; i++) {
    await delay(600);
    idle.samples.push(await readTraffic());
  }
  for (const sample of idle.samples) assert.deepEqual(sample, previous, 'Idle Signal workspace must not circulate view or state IPC');
}

async function saveHostScreenshot(page, name) {
  const file = 'host-' + name + '.png';
  await page.screenshot({ path: path.join(output, file), timeout: 15000 });
  observed.screenshots ??= { scope: 'host renderer only; external Signal HWND pixels are not asserted', files: [] };
  observed.screenshots.files.push(file);
}

async function run() {
  const manifestArg = process.argv[2];
  if (process.platform !== 'win32' || !manifestArg || !path.isAbsolute(manifestArg)) {
    throw new Error('Usage on Windows: node tests/signal-desktop.cjs <absolute verified managed Signal runtime.json>');
  }
  fixture = prepare(manifestArg);
  let playwright;
  try { playwright = require('playwright'); }
  catch { playwright = require(process.env.FREE_PLAYWRIGHT_PATH || 'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'); }
  const env = { ...process.env, FREE_REBUILD_DATA_DIR: fixture.data };
  for (const key of Object.keys(env)) {
    const name = key.toUpperCase();
    if (name === 'ELECTRON_RUN_AS_NODE' || name === 'NODE_OPTIONS' || name.startsWith('FLYME_SIGNAL_') || name.startsWith('FREE_REBUILD_') && key !== 'FREE_REBUILD_DATA_DIR') delete env[key];
  }
  host = await playwright._electron.launch({ executablePath: fixture.executable, args: [fixture.source], env, timeout: 40000 });
  host.on('close', () => { hostExitedAt = Date.now(); });
  hostPid = await host.evaluate(() => process.pid);
  assert.ok(currentOwnedProcesses().some(process => process.pid === hostPid && process.role === 'host'), 'Isolated host process identity unavailable');
  const page = await host.firstWindow();
  page.setDefaultTimeout(10000);
  await page.getByTestId('platform-signal').waitFor();
  const initial = await invoke(page, 'getState');
  assert.equal(initial.runtime.dataDir, fixture.data);
  assert.deepEqual(initial.accounts, []);
  const platform = initial.platforms.find(item => item.id === 'signal');
  assert.equal(platform?.available, true, platform?.reason || 'The current production main has not enabled the verified runtime');
  // Use the ordinary window-close command and its production quit coordinator later.
  await invoke(page, 'saveSettings', { clientCloseType: 2 });
  const parent = await browserWindow(host);
  const traffic = await observeViewTraffic(host, page);
  const clientHandles = new Map();
  const windows = options => nativeState(parent, { knownHandles: [...clientHandles.values()], ...options });
  async function expectPhysicalScreen(label, child) {
    const filename = 'physical-' + label;
    const value = await until('foreground physical screen: ' + label, () => {
      const probe = runPowerShell(fs.readFileSync(path.join(__dirname, 'fixtures/signal-screen-probe.ps1'), 'utf8'), {
        SIGNAL_PAINT_PARENT: parent.handle, SIGNAL_PAINT_PARENT_PID: String(parent.pid),
        SIGNAL_PAINT_CHILD: child.handle, SIGNAL_PAINT_CHILD_PID: String(child.pid),
        SIGNAL_PAINT_PREFIX: path.join(output, filename)
      });
      return probe.waitingForForeground ? null : probe;
    }, 240000);
    fs.writeFileSync(path.join(output, filename + '.json'), JSON.stringify(value, null, 2));
    assert.equal(value.foreground, parent.handle, 'The actual display must belong to the isolated host');
    assert.equal(value.child.parent, value.container.handle);
    assert.equal(value.container.parent, parent.handle);
    assert.ok(value.underPoints.every(point => point.window.pid === child.pid), 'Signal must own the sampled physical screen area');
    // This is the desktop bitmap, not capturePage/DOM. The white-screen red
    // reproduction has 0–6 dark samples; the real linking page has >2000.
    assert.ok(value.stats.child.dark > 100 && value.stats.child.distinctColors > 20,
      'Actual desktop pixels contain no Signal UI; DOM and HWND geometry are insufficient');
    (observed.physicalScreens ??= []).push({ label, file: filename + '-child.png', stats: value.stats.child });
  }
  const isSignal = process => samePath(process.ExecutablePath, fixture.signal.executable);
  async function expectActive(label, active, hidden = []) {
    const attempt = observed.lastActiveAttempt = { label };
    try {
      return await until(label, async () => {
        const current = attempt.native = windows();
        const size = attempt.guestBounds = await guestBounds(page);
        const { selectedId, runtime } = await invoke(page, 'getState');
        attempt.rendererState = { selectedId, openAccountIds: runtime.openAccountIds, accountStates: runtime.accountStates };
        const selected = runtime.accountStates[selectedId];
        if (selected?.state === 'error') {
          const snapshot = await traffic.snapshot();
          const error = snapshot.viewErrors[selectedId] || snapshot.latestNative[selectedId]?.error || snapshot.appError || selected.label;
          throw new Error(label + ': ' + error);
        }
        const clients = current.processes.filter(isSignal);
        const candidate = current.windows.find(window => clients.some(process => process.ProcessId === window.pid) && window.visible);
        if (!candidate || active && candidate.pid !== active || !hidden.every(pid => current.tracked.some(window => window.pid === pid && window.parked && !window.visible))) return null;
        if (Object.keys(size).some(key => Math.abs(candidate.bounds[key] - size[key]) > 2)) return null;
        currentOwnedProcesses();
        clientHandles.set(candidate.pid, candidate.handle);
        return { ...candidate, dpi: current.dpi };
      });
    } catch (error) {
      const [messages, rendererErrors] = await Promise.allSettled([traffic.snapshot(), traffic.rendererErrors()]);
      if (messages.status === 'fulfilled') {
        attempt.latestNativeViews = messages.value.latestNative;
        attempt.viewErrors = messages.value.viewErrors;
        attempt.appError = messages.value.appError;
      } else attempt.viewProbeError = messages.reason.message;
      if (rendererErrors.status === 'fulfilled') attempt.rendererErrors = rendererErrors.value;
      else attempt.rendererErrorProbeError = rendererErrors.reason.message;
      throw error;
    }
  }
  async function expectHidden(pids, { focusInHost = false } = {}) {
    return until('Signal windows hidden', () => {
      const current = windows({ identifyForegroundProcess: focusInHost });
      const matched = current.tracked.filter(window => pids.includes(window.pid));
      if (!pids.every(pid => matched.some(window => window.pid === pid && window.parked && !window.visible))) return null;
      const { foreground, focusPid, dpi } = current;
      if (focusInHost) {
        observed.modalFocusProbe = { foreground, focusPid };
        if (foreground.processName?.toLowerCase() === 'lockapp.exe') {
          physicalFocus = { status: 'blocked', verified: false, reason: 'windows-lock-screen', foreground, focusPid };
        } else if (foreground.pid !== parent.pid || focusPid !== parent.pid) {
          return null;
        }
      }
      return { windows: matched, foreground, focusPid, dpi };
    }, 20000);
  }
  async function profileFor(account) {
    const profile = path.join(fixture.data, 'signal', digest(account.id));
    await until('Signal profile materialized', () => ['config.json', 'sql/db.sqlite'].some(file => fs.existsSync(path.join(profile, file))));
    return profile;
  }

  const demo = await addAccount(page, 'demo', '本地网页对照');
  const alpha = await addAccount(page, 'signal', 'Signal 验收 A');
  const windowA = await expectActive('Signal A embedded');
  const profileA = await profileFor(alpha);
  const beta = await addAccount(page, 'signal', 'Signal 验收 B');
  const windowB = await expectActive('Signal B embedded and A hidden', null, [windowA.pid]);
  const profileB = await profileFor(beta);
  assert.notEqual(windowA.pid, windowB.pid);
  assert.notEqual(profileA, profileB);
  const opened = await invoke(page, 'getState');
  assert.ok([alpha.id, beta.id].every(id => opened.runtime.openAccountIds.includes(id)));
  observed.initial = { parent, alpha: { ...windowA, profile: profileA }, beta: { ...windowB, profile: profileB } };
  checks.push('two-managed-signal-processes-have-independent-profiles-and-native-parent');
  await assertQuietWorkspace(traffic.counts);
  await saveHostScreenshot(page, 'signal-workspace');
  checks.push('idle-signal-workspace-does-not-loop-view-and-state-reports');

  await selectAccount(page, alpha);
  await expectActive('Signal A restored on account switch', windowA.pid, [windowB.pid]);
  await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
  const beforeResize = await guestBounds(page);
  await host.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0], [width, height] = win.getContentSize();
    win.setContentSize(width === 1180 ? 1240 : 1180, height === 740 ? 790 : 740);
  });
  await until('host workspace resize', async () => (await guestBounds(page)).width !== beforeResize.width, 20000);
  observed.resized = await expectActive('native bounds updated on resize', windowA.pid, [windowB.pid]);
  const physicalTitle = 'Signal physical desktop ' + path.basename(output) + ' PID ' + parent.pid;
  await host.evaluate(({ BrowserWindow }, title) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setTitle(title);
    win.focus();
  }, physicalTitle);
  fs.writeFileSync(path.join(output, 'foreground-ready.json'), JSON.stringify({ title: physicalTitle, ...parent }));
  console.log('FOREGROUND_READY ' + JSON.stringify({ title: physicalTitle, ...parent, output }));
  await page.evaluate(() => { window.configExportProbe = free.invoke('exportConfig', {}); });
  observed.saveDialog = await until('isolated native save dialog', () => cancelIsolatedSaveDialog(parent, windowA), 20000);
  assert.equal(observed.saveDialog.signalVisible, false, 'Signal must be hidden while the native save dialog is open');
  assert.deepEqual(await page.evaluate(() => window.configExportProbe), { cancelled: true });
  await expectActive('Signal restored after native save dialog cancellation', windowA.pid, [windowB.pid]);
  checks.push('native-save-dialog-hides-signal-and-cancellation-restores-it');

  const downloadFile = path.join(output, 'background-blob.bin');
  await host.evaluate(async ({ webContents, dialog }, filePath) => {
    const guest = webContents.getAllWebContents().find(contents => contents.getURL().endsWith('/src/demo.html'));
    const original = dialog.showSaveDialog;
    dialog.showSaveDialog = (owner, options) => {
      if (options.title !== '保存网页下载') return original.call(dialog, owner, options);
      dialog.showSaveDialog = original;
      if (options.defaultPath !== 'signal-window-test.bin') throw new Error('Unexpected suggested download filename');
      return Promise.resolve({ canceled: false, filePath });
    };
    await guest.executeJavaScript(`(() => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([new Uint8Array([0, 127, 128, 255])]));
      link.download = 'signal-window-test.bin';
      link.click();
    })()`, true);
  }, downloadFile);
  await until('original background Blob download committed', () => fs.existsSync(downloadFile), 20000);
  assert.deepEqual([...fs.readFileSync(downloadFile)], [0, 127, 128, 255]);
  await expectActive('Signal restored after background guest download', windowA.pid, [windowB.pid]);
  checks.push('background-guest-saves-original-blob-and-restores-active-signal');
  await expectPhysicalScreen('account-switch-resize', windowA);
  await host.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.focus();
    win.webContents.focus();
  });
  await page.locator('[data-select-account="' + alpha.id + '"]').click({ button: 'right' });
  await page.locator('#menu-edit').click();
  await page.getByTestId('account-form').waitFor();
  await page.getByTestId('account-name').focus();
  observed.modal = await expectHidden([windowA.pid, windowB.pid], { focusInHost: true });
  assert.equal(await page.evaluate(() => document.querySelector('#modal').contains(document.activeElement)), true);
  if (physicalFocus.status !== 'blocked') {
    assert.equal(await page.evaluate(() => document.hasFocus()), true);
    physicalFocus = { status: 'passed', verified: true, ...observed.modalFocusProbe };
    checks.push('host-modal-retains-physical-focus-with-signal-hidden');
  }
  await saveHostScreenshot(page, 'signal-account-dialog');
  await page.locator('#modal-close').click();
  await expectActive('Signal A restored after modal', windowA.pid, [windowB.pid]);
  await expectPhysicalScreen('after-modal', windowA);
  await page.locator('[data-window=minimize]').click();
  observed.minimized = await expectHidden([windowA.pid, windowB.pid]);
  await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].restore());
  await expectActive('Signal A restored after host minimize', windowA.pid, [windowB.pid]);
  await expectPhysicalScreen('after-minimize', windowA);
  checks.push('account-switch-resize-modal-and-minimize-control-real-signal-windows');

  await selectAccount(page, demo);
  observed.demo = await expectHidden([windowA.pid, windowB.pid]);
  await until('local demo WebContentsView attached', () => host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children.some(view => view.webContents?.getURL().endsWith('/src/demo.html'))), 20000);
  assert.equal((await invoke(page, 'getState')).selectedId, demo.id);
  await page.evaluate(id => {
    window.signalAcceptanceContextViews = 0;
    window.signalAcceptanceStopContextProbe = free.onView(view => {
      if (view.accountId === id && view.kind === 'native' && typeof view.viewId === 'string' && view.viewId &&
          typeof view.conversationId === 'string' && typeof view.conversationTitle === 'string' &&
          typeof view.conversationType === 'string' && typeof view.conversationKey === 'string' && view.signal?.status === 'ready') {
        window.signalAcceptanceContextViews++;
      }
    });
  }, alpha.id);
  await selectAccount(page, alpha);
  await expectActive('Signal A restored after demo', windowA.pid, [windowB.pid]);
  await expectPhysicalScreen('after-web-account', windowA);
  checks.push('actual-desktop-signal-pixels-survive-account-modal-minimize-and-web-switches');
  observed.contextViewsAfterReturn = await until('fresh ready Signal context delivered after reselection', () =>
    page.evaluate(() => window.signalAcceptanceContextViews), 20000);
  await page.evaluate(() => {
    window.signalAcceptanceStopContextProbe();
    delete window.signalAcceptanceStopContextProbe;
    delete window.signalAcceptanceContextViews;
  });
  checks.push('native-and-local-web-views-switch-without-overlap');
  checks.push('returning-to-signal-delivers-current-context-to-renderer');


  const ownedMarker = path.join(profileA, 'host-acceptance-profile-marker.txt');
  fs.writeFileSync(ownedMarker, 'isolated Signal profile A');
  assert.equal(fs.existsSync(path.join(profileB, path.basename(ownedMarker))), false);
  await invoke(page, 'suspendAccount', { id: alpha.id });
  await until('old Signal A process exits', () => !windows().processes.some(process => process.ProcessId === windowA.pid));
  await page.getByTestId('reopen-account').click();
  const reopened = await expectActive('Signal A reopened', null, [windowB.pid]);
  assert.notEqual(reopened.pid, windowA.pid);
  assert.equal(await profileFor(alpha), profileA);
  assert.equal(fs.readFileSync(ownedMarker, 'utf8'), 'isolated Signal profile A');
  observed.reopened = reopened;
  checks.push('same-account-reopens-in-its-original-profile-after-actual-process-exit');

  const helper = windows().processes.filter(process => samePath(process.ExecutablePath, fixture.signal.windowHost));
  assert.equal(helper.length, 1, 'Window helper must be the verified native helper owned by host');
  const shutdownFile = path.join(output, 'shutdown-order.json');
  const subprocesses = [reopened.pid, windowB.pid, helper[0].ProcessId];
  await observeShutdown(host, subprocesses, shutdownFile);
  const closed = host.waitForEvent('close', { timeout: 180000 });
  quitRequested = true;
  const closeClick = page.locator('[data-window=close]').click();
  await Promise.all([closeClick, closed]);
  host = null;
  const phases = JSON.parse(fs.readFileSync(shutdownFile, 'utf8'));
  assert.deepEqual(phases.slice(-2).map(phase => phase.phase), ['close', 'closed']);
  for (const phase of phases.slice(-2)) assert.deepEqual(phase.status, subprocesses.map(pid => ({ pid, state: 'exited' })));
  checks.push('both-signal-processes-and-helper-exit-before-final-host-close');
}

if (require.main === module) run().then(() => {
  const result = { passed: physicalFocus.verified, status: physicalFocus.status, functionalChecksPassed: true, checks, physicalFocus, observed, output, realSignalClient: true, realDataTouched: false, accountLinked: false, messagesSent: false };
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  if (!result.passed) process.exitCode = 2;
}).catch(async error => {
  const result = { passed: false, status: 'failed', functionalChecksPassed: false, checks, physicalFocus, observed, error: error.stack, realDataTouched: false };
  if (output) fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(result, null, 2));
  console.error(error);
  process.exitCode = 1;
  try {
    result.cleanup = await cleanupFailedRun();
    if (output) fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(result, null, 2));
    if (result.cleanup.error || result.cleanup.probeError || result.cleanup.remaining.length) console.error('Owned process cleanup did not complete; see failure-cleanup.json');
  } catch (cleanupError) {
    console.error('Could not save cleanup evidence:', cleanupError);
  }
});

module.exports = { nativeState, prepare, runPowerShell };
