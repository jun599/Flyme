'use strict';

// Actual unlinked Signal renderer, authenticated bridge and Win32 embedding.
// Uses fresh profiles only; production presentation owns Electron show/hide.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readSignalRuntime } = require('../src/signal-runtime.cjs');
const { SignalLocalBridge } = require('../src/signal-bridge.cjs');
const { SignalWindowHost } = require('../src/signal-window.cjs');
const { observeSignalFocus } = require('./fixtures/signal-focus-relay.cjs');

const root = path.resolve(__dirname, '..');
let playwright;
try { playwright = require('playwright'); }
catch { playwright = require(process.env.FREE_PLAYWRIGHT_PATH || 'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'); }
const base = path.join(root, 'output/signal-startup');
fs.mkdirSync(base, { recursive: true });
const output = fs.mkdtempSync(path.join(base, 'run-'));
const result = { passed: false, scenarios: [], output };
let parentApp, client, presenter, bridge;

function environment(extra) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^(FLYME_SIGNAL_|SIGNAL_|NODE_CONFIG|MOCK_TEST$|NODE_OPTIONS$|ELECTRON_RUN_AS_NODE$)/i.test(name)) delete env[name];
  }
  return { ...env, ...extra };
}

async function rendererState(page) {
  const dom = await page.evaluate(() => ({
    children: document.querySelector('#app-container')?.childElementCount ?? null,
    welcome: !!document.querySelector('.EntryPoint--SignalLogo'),
    installer: !!document.querySelector('.module-InstallScreenQrCodeNotScannedStep'),
    qrLoaded: !!document.querySelector('.module-InstallScreenQrCodeNotScannedStep__qr-code--loaded svg'),
    qrError: document.querySelector('.module-InstallScreenQrCodeNotScannedStep__qr-code__error-message')?.textContent ?? null,
    title: document.title,
  }));
  const appView = await client.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL().endsWith('/background.html'));
    return win.webContents.executeJavaScriptInIsolatedWorld(999, [{ code: 'window.reduxStore?.getState().app.appView ?? null' }]);
  });
  const nativeVisibleResolved = await client.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(candidate => candidate.webContents.getURL().endsWith('/background.html'));
    return win.webContents.executeJavaScriptInIsolatedWorld(999, [{ code: 'Promise.race([window.IPC.whenWindowVisible().then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 40))])' }]);
  });
  return { ...dom, appView, nativeVisibleResolved };
}

async function scenario(runtime, parent, mode, serviceEnvironment) {
  const observed = { mode, serviceEnvironment, stateReports: 0, helperErrors: [] };
  result.scenarios.push(observed);
  const profile = path.join(output, mode + '-profile');
  let expectedPid, registration, page, identity, attached = false, primaryError;
  let focusRelay;
  let resolveReady, rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  ready.catch(() => {});
  const startupTimer = setTimeout(() => rejectReady(new Error('Signal authenticated native attachment timed out')), 45000);
  const present = async () => {
    await presenter.bounds(mode, { x: 0, y: 0, width: 800, height: 650 });
    observed.nativePresentation = await presenter.visible(mode, true);
    assert.equal(observed.nativePresentation.visible, true);
    assert.equal(observed.nativePresentation.parent, parent.handle);
    observed.stateReportsAtPresentation = observed.stateReports;
    await registration.present(true);
  };
  presenter = new SignalWindowHost({ executable: runtime.windowHost, parent,
    onFailure: error => { observed.helperErrors.push(error.message); rejectReady(error); } });
  bridge = new SignalLocalBridge({
    onReady: (_id, info) => {
      identity = info;
      void (async () => {
        assert.equal(info.pid, expectedPid);
        await presenter.attach(mode, info);
        attached = true;
        if (mode === 'early') await present();
        resolveReady();
      })().catch(rejectReady);
    },
    onState: (_id, state) => { assert.equal(state.linked, false); observed.stateReports++; },
    onDisconnect: (_id, error) => rejectReady(error),
  });
  const address = await bridge.start();
  registration = bridge.register(mode, {
    configure: () => {},
    configuration: () => { throw new Error('Unlinked startup must not request chat configuration'); },
    request: () => { throw new Error('Unlinked startup must not translate or send messages'); },
    cancel: () => {},
  });
  const pending = [], upgrade = bridge.upgrade.bind(bridge);
  bridge.upgrade = (...args) => { if (expectedPid) upgrade(...args); else pending.push(args); };
  try {
    client = await playwright._electron.launch({
      executablePath: runtime.executable, args: runtime.args, cwd: runtime.cwd, timeout: 45000,
      env: environment({ NODE_ENV: serviceEnvironment, FLYME_SIGNAL_URL: address,
        FLYME_SIGNAL_TOKEN: registration.token, FLYME_SIGNAL_ACCOUNT_ID: mode, FLYME_SIGNAL_DATA_DIR: profile }),
    });
    expectedPid = await client.evaluate(() => process.pid);
    registration.bindProcess(expectedPid);
    pending.splice(0).forEach(args => upgrade(...args));
    const deadline = Date.now() + 45000;
    while (!page && Date.now() < deadline) {
      page = client.windows().find(candidate => candidate.url().endsWith('/background.html'));
      if (!page) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(page, 'Official Signal background.html renderer must load');
    page.setDefaultTimeout(45000);
    await ready;
    clearTimeout(startupTimer);
    focusRelay = observeSignalFocus(presenter, registration, mode);
    observed.identity = identity;
    const defaults = JSON.parse(fs.readFileSync(path.join(runtime.cwd, 'config/default.json')));
    const official = JSON.parse(fs.readFileSync(path.join(runtime.cwd, 'config/production.json')));
    const configurationKeys = [...new Set([...Object.keys(official), 'certificateAuthority', 'resourcesUrl'])].sort();
    observed.configuration = await client.evaluate(({ app }, keys) => {
      const require = process.getBuiltinModule('node:module').createRequire(process.getBuiltinModule('node:path').join(app.getAppPath(), 'package.json'));
      const config = require('config');
      const values = Object.fromEntries(keys.map(key => [key, config.get(key)]));
      return { environment: process.env.NODE_ENV, profile: app.getPath('userData'), devTools: config.get('openDevTools'),
        serverUrl: values.serverUrl, storageUrl: values.storageUrl,
        configurationHash: require('node:crypto').createHash('sha256').update(JSON.stringify(values)).digest('hex') };
    }, configurationKeys);
    assert.equal(observed.configuration.profile, profile);
    assert.equal(observed.configuration.environment, serviceEnvironment);
    if (serviceEnvironment === 'production') {
      const expected = { ...defaults, ...official };
      const hash = require('node:crypto').createHash('sha256').update(JSON.stringify(Object.fromEntries(configurationKeys.map(key => [key, expected[key]])))).digest('hex');
      assert.equal(observed.configuration.configurationHash, hash, 'Full official production endpoints and trust parameters');
      assert.equal(observed.configuration.devTools, false);
    }
    if (mode === 'late') {
      const stateDeadline = Date.now() + 45000;
      while ((await rendererState(page)).appView !== 'Blank' && Date.now() < stateDeadline) await new Promise(resolve => setTimeout(resolve, 100));
      observed.beforePresentation = await rendererState(page);
      assert.equal(observed.beforePresentation.appView, 'Blank');
      await present();
    } else {
      assert.equal(observed.stateReportsAtPresentation, 0, 'Early presentation must precede the renderer state observer');
    }
    const selector = serviceEnvironment === 'production' ? '.module-InstallScreenQrCodeNotScannedStep' : '.EntryPoint--SignalLogo';
    await page.locator(selector).waitFor({ state: 'visible', timeout: 45000 });
    observed.rendered = await rendererState(page);
    assert.equal(observed.rendered.appView, serviceEnvironment === 'production' ? 'Installer' : 'EntryPoint');
    if (mode === 'late') assert.equal(observed.rendered.nativeVisibleResolved, true, 'Acknowledged Electron presentation must deliver the official show/activate event');
    if (mode === 'early') {
      // Reload discards the renderer's listeners and visibility promise. The
      // main bridge remains active, and no new presentation event is sent.
      await page.reload();
      await page.locator(selector).waitFor({ state: 'visible', timeout: 45000 });
      observed.replayedAfterReload = await rendererState(page);
      assert.equal(observed.replayedAfterReload.appView, observed.rendered.appView);
      assert.equal(observed.replayedAfterReload.nativeVisibleResolved, false, 'Reload must use the bridge snapshot, not Electron activate');
    }
    if (serviceEnvironment === 'production' && mode === 'early') {
      // Rendering the installer is distinct from obtaining a real linking QR.
      // This does not scan, link an account, or send a message.
      await page.locator('.module-InstallScreenQrCodeNotScannedStep__qr-code--loaded svg').waitFor({ state: 'visible', timeout: 60000 });
      observed.productionQr = { loaded: true };
    }
    await page.screenshot({ path: path.join(output, mode + '-signal.png') });
    observed.passed = true;
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    clearTimeout(startupTimer);
    let focusRelayError;
    try { await focusRelay?.stop(); }
    catch (error) {
      focusRelayError = error;
      observed.focusRelayError = error.message;
      observed.passed = false;
    }
    if (page) {
      try { observed.lastRenderer = await rendererState(page); }
      catch (error) { observed.rendererProbeError = error.message; }
    }
    try {
      if (client) { await client.close(); client = null; }
      if (attached) await presenter.detach(mode);
      await presenter.close(); presenter = null;
      await bridge.close(); bridge = null;
    } catch (error) {
      observed.cleanupError = error.message;
      if (!primaryError && !focusRelayError) throw error;
    }
    if (!primaryError && focusRelayError) throw focusRelayError;
  }
}

async function run() {
  const verified = readSignalRuntime(root, path.resolve(process.argv[2]));
  assert.equal(verified.available, true, verified.reason);
  const runtime = verified.runtime;
  parentApp = await playwright._electron.launch({ executablePath: runtime.executable,
    args: [path.join(__dirname, 'fixtures/signal-native-window.cjs')], timeout: 30000,
    env: environment({ SIGNAL_WINDOW_FIXTURE_PROFILE: path.join(output, 'parent-profile') }) });
  await parentApp.firstWindow();
  const parent = await parentApp.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setTitle('Signal startup isolated acceptance');
    win.setContentSize(800, 650);
    const bytes = win.getNativeWindowHandle();
    return { pid: process.pid, handle: (bytes.length === 8 ? bytes.readBigUInt64LE() : BigInt(bytes.readUInt32LE())).toString() };
  });
  fs.writeFileSync(path.join(output, 'parent-identity.json'), JSON.stringify(parent));
  for (const mode of ['early', 'late']) await scenario(runtime, parent, mode, process.argv[3] || 'production');
  result.passed = true;
}

run().catch(error => { result.error = error.stack; process.exitCode = 1; }).finally(async () => {
  const cleanupErrors = [];
  for (const instance of [client, presenter, bridge, parentApp]) {
    if (instance) { try { await instance.close(); } catch (error) { cleanupErrors.push(error.message); } }
  }
  if (cleanupErrors.length) { result.cleanupErrors = cleanupErrors; result.passed = false; process.exitCode = 1; }
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
});
