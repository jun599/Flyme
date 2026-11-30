'use strict';

// Three isolated Electron processes exercise the manager, bridge, and real Win32 helper together.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { SignalClients, signalProfileDirectory } = require('../src/signal-client.cjs');
const { SignalWindowHost } = require('../src/signal-window.cjs');
const { SignalTranslationSession } = require('../src/signal-translation.cjs');
const { TranslationQueue } = require('../src/translation-queue.cjs');

const root = path.resolve(__dirname, '..');
let playwright;
try { playwright = require('playwright'); }
catch { playwright = require(process.env.FREE_PLAYWRIGHT_PATH || 'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'); }
const base = path.join(root, 'output', 'signal-client-window');
fs.mkdirSync(base, { recursive: true });
const output = fs.mkdtempSync(path.join(base, 'run-'));
const fixtureRuntime = path.join(output, 'runtime');
const dataDirectory = path.join(output, 'managed-profiles');
const cacheDirectory = path.join(output, 'cache');
const checks = [];

function linkRuntime(source, destination) {
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (source === path.join(root, 'runtime', 'resources') && entry.name === 'app') continue;
    const from = path.join(source, entry.name), to = path.join(destination, entry.name);
    if (entry.isDirectory()) linkRuntime(from, to); else fs.linkSync(from, to);
  }
}

function writeBootstrap() {
  const entry = path.join(fixtureRuntime, 'resources', 'app');
  fs.mkdirSync(entry, { recursive: true });
  fs.writeFileSync(path.join(entry, 'package.json'), JSON.stringify({ name: 'signal-managed-window-fixture', version: '1.0.0', main: 'index.cjs' }));
  const hostFixture = require.resolve('./fixtures/signal-native-window.cjs');
  const managedFixture = require.resolve('./fixtures/signal-managed-window.cjs');
  fs.writeFileSync(path.join(entry, 'index.cjs'),
    'require(process.env.FLYME_SIGNAL_ACCOUNT_ID ? ' + JSON.stringify(managedFixture) + ' : ' + JSON.stringify(hostFixture) + ');\n');
}

function inspectWindows(windows) {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -Name WindowProbe -Namespace SignalClientTest -MemberDefinition @'",
    '[StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }',
    '[StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }',
    '[DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);',
    '[DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hwnd);',
    '[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);',
    '[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);',
    '[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect bounds);',
    '[DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);',
    '[DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr hwnd, ref Point point);',
    "'@",
    '$previousDpi = [SignalClientTest.WindowProbe]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))',
    "if ($previousDpi -eq [IntPtr]::Zero) { throw 'Probe DPI mode unavailable' }",
    '$states = @(foreach ($value in ($env:SIGNAL_CLIENT_TEST_HANDLES -split ",")) {',
    '  $hwnd = [IntPtr]::new([long]$value)',
    '  [uint32]$ownerPid = 0',
    '  $thread = [SignalClientTest.WindowProbe]::GetWindowThreadProcessId($hwnd, [ref]$ownerPid)',
    '  $container = [SignalClientTest.WindowProbe]::GetParent($hwnd)',
    '  $parent = [SignalClientTest.WindowProbe]::GetParent($container)',
    '  [uint32]$containerPid=0; [uint32]$rootPid=0',
    '  $null=[SignalClientTest.WindowProbe]::GetWindowThreadProcessId($container,[ref]$containerPid)',
    '  $null=[SignalClientTest.WindowProbe]::GetWindowThreadProcessId($parent,[ref]$rootPid)',
    '  $state = @{pid=$ownerPid; thread=$thread; parent=$parent.ToInt64().ToString(); parentVisible=[SignalClientTest.WindowProbe]::IsWindowVisible($parent); parentPid=$rootPid; containerPid=$containerPid; container=$container.ToInt64().ToString(); visible=[SignalClientTest.WindowProbe]::IsWindowVisible($hwnd)}',
    '  if ($thread -eq 0) { $state; continue }',
    '  $rect = New-Object SignalClientTest.WindowProbe+Rect',
    '  $point = New-Object SignalClientTest.WindowProbe+Point',
    "  if (-not [SignalClientTest.WindowProbe]::GetWindowRect($hwnd, [ref]$rect)) { throw 'Probe GetWindowRect failed' }",
    '  $point.X = $rect.Left; $point.Y = $rect.Top',
    '  if ($parent -ne [IntPtr]::Zero) {',
    "    if (-not [SignalClientTest.WindowProbe]::ScreenToClient($parent, [ref]$point)) { throw 'Probe ScreenToClient failed' }",
    '    $scale = [SignalClientTest.WindowProbe]::GetDpiForWindow($parent) / 96.0',
    '  } else { $scale = [SignalClientTest.WindowProbe]::GetDpiForWindow($hwnd) / 96.0 }',
    '  $state.bounds = @{x=$point.X/$scale; y=$point.Y/$scale; width=($rect.Right-$rect.Left)/$scale; height=($rect.Bottom-$rect.Top)/$scale}',
    '  $state',
    '})',
    'ConvertTo-Json -InputObject $states -Compress -Depth 4'
  ].join('\n');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    env: { ...process.env, SIGNAL_CLIENT_TEST_HANDLES: windows.map(window => window.handle).join(',') },
    encoding: 'utf8', windowsHide: true, timeout: 15000
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function assertBounds(actual, expected) {
  for (const key of ['x', 'y', 'width', 'height']) {
    assert.ok(Math.abs(actual[key] - expected[key]) <= 1, key + ' bounds differed: ' + JSON.stringify({ actual, expected }));
  }
}

function assertWindows(parent, windows, active, bounds) {
  const states = inspectWindows(windows);
  assert.equal(new Set(states.map(state => state.container)).size, windows.length);
  for (const [index, state] of states.entries()) {
    assert.equal(state.pid, windows[index].pid);
    assert.ok(state.thread > 0);
    const presented = windows[index].accountId === active;
    assert.equal(state.visible, presented);
    if (presented) {
      assert.equal(state.parent, parent.handle);
      assertBounds(state.bounds, bounds);
    } else {
      assert.notEqual(state.parent, parent.handle);
      assert.equal(state.parentVisible, false);
      assert.ok(state.containerPid > 0 && state.parentPid === state.containerPid);
    }
  }
}

function marker(accountId) {
  const profile = signalProfileDirectory(dataDirectory, accountId);
  const value = JSON.parse(fs.readFileSync(path.join(profile, 'fixture-window.json'), 'utf8'));
  assert.equal(value.accountId, accountId);
  assert.equal(value.profile, profile);
  return value;
}

function assertGracefulExit(window) {
  const exits = fs.readFileSync(path.join(window.profile, 'fixture-graceful-exits.txt'), 'utf8').trim().split('\n');
  assert.ok(exits.includes(String(window.pid)));
}

let host, manager, presenter;
const queue = new TranslationQueue();
const failures = [];

async function run() {
  const build = spawnSync(process.execPath, [path.join(root, 'scripts/signal/build-window-host.cjs'), path.join(output, 'native')], { encoding: 'utf8', windowsHide: true });
  if (build.error) throw build.error;
  assert.equal(build.status, 0, build.stderr || build.stdout);
  linkRuntime(path.join(root, 'runtime'), fixtureRuntime);
  writeBootstrap();
  const executable = path.join(fixtureRuntime, 'electron.exe');
  const hostEnv = { ...process.env, SIGNAL_WINDOW_FIXTURE_PROFILE: path.join(output, 'host-profile') };
  for (const name of ['ELECTRON_RUN_AS_NODE', 'FLYME_SIGNAL_ACCOUNT_ID']) delete hostEnv[name];
  host = await playwright._electron.launch({ executablePath: executable, env: hostEnv, timeout: 30000 });
  await host.firstWindow();
  const parent = await host.evaluate(({ BrowserWindow }) => {
    const bytes = BrowserWindow.getAllWindows()[0].getNativeWindowHandle();
    return { pid: process.pid, handle: (bytes.length === 8 ? bytes.readBigUInt64LE() : BigInt(bytes.readUInt32LE())).toString() };
  });
  const accounts = new Map(['alpha', 'beta'].map(id => [id, { id, platform: 'signal', isOff: false }]));
  manager = new SignalClients({
    runtime: { executable, args: [] }, dataDirectory, cacheDirectory,
    getAccount: id => accounts.get(id),
    createSession: accountId => new SignalTranslationSession({
      accountId, queue, cacheDirectory, getTranslation: () => ({ incoming: true, outgoing: true, from: 'en', to: 'zh', outgoingTo: 'en' }),
      getServiceIdentity: () => 'local-fixture', getSettings: () => ({ historyTranslation: true }),
      isSelected: () => false, translate: async () => { throw new Error('Window fixture must not perform translations'); }
    }),
    createPresenter: onFailure => {
      presenter = new SignalWindowHost({
        executable: path.join(output, 'native', 'SignalWindowHost.exe'), parent,
        onFailure: error => { failures.push(error.message); onFailure(error); }
      });
      return presenter;
    },
    startupTimeout: 15000
  });
  await Promise.all(['alpha', 'beta'].map(id => manager.ensureStarted(id)));
  const alpha = marker('alpha'), beta = marker('beta');
  assert.notEqual(alpha.pid, beta.pid);
  assert.notEqual(alpha.profile, beta.profile);
  assert.equal(manager.snapshot('alpha').pid, alpha.pid);
  assert.equal(manager.snapshot('beta').pid, beta.pid);
  assertWindows(parent, [alpha, beta], null);
  checks.push('two-authenticated-electron-pids-use-independent-profiles-and-attach-hidden');

  const initialBounds = { x: 20, y: 30, width: 390, height: 260 };
  const resizedBounds = { x: 75, y: 60, width: 440, height: 310 };
  await manager.setPresentation('beta', initialBounds);
  assertWindows(parent, [alpha, beta], 'beta', initialBounds);
  await manager.setPresentation('alpha', resizedBounds);
  assertWindows(parent, [alpha, beta], 'alpha', resizedBounds);
  await manager.setPresentation(null);
  assertWindows(parent, [alpha, beta], null);
  checks.push('switch-resize-and-hide-match-actual-window-dip-geometry');

  const oldAlpha = manager.records.get('alpha');
  const saved = path.join(alpha.profile, 'fixture-persistent-data.txt');
  fs.writeFileSync(saved, 'alpha');
  assert.equal(fs.existsSync(path.join(beta.profile, path.basename(saved))), false);
  const stop = manager.stop('alpha');
  const reopen = manager.ensureStarted('alpha');
  await Promise.all([stop, reopen]);
  assert.equal((await oldAlpha.exit).code, 0);
  assertGracefulExit(alpha);
  const reopened = marker('alpha');
  assert.notEqual(reopened.pid, alpha.pid);
  assert.notEqual(manager.snapshot('alpha').generation, oldAlpha.generation);
  assert.equal(reopened.profile, alpha.profile);
  assert.equal(fs.readFileSync(saved, 'utf8'), 'alpha');
  assert.equal(inspectWindows([alpha])[0].thread, 0);
  assertWindows(parent, [reopened, beta], null);
  checks.push('same-account-reopens-after-real-exit-with-original-profile');

  const activeRecords = [...manager.records.values()];
  await manager.setPresentation('alpha', initialBounds);
  await manager.closeAll();
  for (const record of activeRecords) assert.equal((await record.exit).code, 0);
  assertGracefulExit(reopened);
  assertGracefulExit(beta);
  assert.equal((await presenter.exit).code, 0);
  assert.equal(manager.bridge.server.listening, false);
  for (const state of inspectWindows([reopened, beta])) assert.equal(state.thread, 0);
  assert.equal(await host.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
  assert.deepEqual(failures, []);
  checks.push('clients-exit-gracefully-and-helper-releases-before-host-window-closes');
}

run().then(async () => {
  await host.close();
  host = null;
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, checks, realSignalClient: false, realDataTouched: false }, null, 2));
  console.log(JSON.stringify({ passed: true, checks, output }));
}).catch(error => {
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: false, checks, error: error.stack }, null, 2));
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  if (manager) await manager.closeAll().catch(error => { console.error(error); process.exitCode = 1; });
  queue.close();
  if (host) await host.close().catch(error => { console.error(error); process.exitCode = 1; });
});
