'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
let playwright;
try { playwright = require('playwright'); }
catch { playwright = require(process.env.FREE_PLAYWRIGHT_PATH || 'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'); }

const base = path.join(root, 'output', 'signal-renderer');
fs.mkdirSync(base, { recursive: true });
const output = fs.mkdtempSync(path.join(base, 'run-'));
const runtime = path.join(output, 'runtime');
const checks = [];

function linkRuntime(source, destination) {
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (source === path.join(root, 'runtime', 'resources') && entry.name === 'app') continue;
    const from = path.join(source, entry.name), to = path.join(destination, entry.name);
    if (entry.isDirectory()) linkRuntime(from, to); else fs.linkSync(from, to);
  }
}

function fixtureMain(root, output) {
  const fs = require('node:fs');
  const path = require('node:path');
  const { app, BrowserWindow, ipcMain } = require('electron');
  const { Store, PLATFORMS } = require(path.join(root, 'src/core.cjs'));
  const profile = path.join(output, 'profile');
  fs.mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  const file = path.join(profile, 'state.json');
  const original = new Store(file);
  original.saveAccount({ platform: 'demo', name: '网页对照' });
  const demo = original.state.accounts[0];
  const platforms = PLATFORMS.map(platform => platform.id === 'signal' ? { ...platform, available: true } : platform);
  const store = new Store(file, String, { platforms });
  let resolveNativeMenu;
  const nativeMenuReady = new Promise(resolve => { resolveNativeMenu = resolve; });
  store.saveAccount({ platform: 'signal', name: '旧代理 Signal' });
  const legacy = store.state.accounts.find(account => account.platform === 'signal');
  store.commit({ ...store.state, accounts: store.state.accounts.map(account => account.id !== legacy.id ? account : {
    ...account, proxy: { enabled: true, server: 'https://legacy.example:8080', username: 'fixture', passwordEncrypted: 'fixture-password' }
  }) });
  globalThis.fixture = { calls: [], nativeMenuReady, demoId: demo.id, legacyId: legacy.id, setAvailable(value) {
    platforms.find(platform => platform.id === 'signal').available = value;
    win.webContents.send('free:state', state());
  } };
  const state = () => ({ ...store.public(), runtime: { dataDir: profile, openAccountIds: store.state.accounts.filter(a => !a.isOff).map(a => a.id) } });
  let win;
  function publishView() {
    const accountId = store.state.selectedId;
    const account = store.state.accounts.find(item => item.id === accountId);
    if (account?.platform === 'signal' && !account.isOff) {
      win.webContents.send('free:view', {
        kind: 'native', accountId, viewId: 'fixture-generation',
        conversationId: 'fixture-chat', conversationTitle: '展示名 · 原生会话', conversationKey: 'fixture-generation:fixture-chat',
        conversationType: 'private', effectiveTranslation: store.effectiveTranslation(accountId, 'fixture-chat'),
        loading: false, error: '', signal: { status: 'ready', linked: true }, nativeUnread: null
      });
    }
  }
  ipcMain.handle('free:invoke', (_event, action, input) => {
    globalThis.fixture.calls.push({ action, input });
    if (action === 'getState') return state();
    if (action === 'getAIHistory') return [{ role: 'user', content: '问' }, { role: 'assistant', content: '答' }];
    if (action === 'showView') { if (input.visible) publishView(); return { ok: true }; }
    if (action === 'captureView') return { frame: null };
    if (action === 'popupNativeContextMenu') {
      resolveNativeMenu(input);
      return new Promise(resolve => { globalThis.fixture.chooseNativeMenu = resolve; });
    }
    if (action === 'closeNativeContextMenu') { globalThis.fixture.chooseNativeMenu?.(null); return {closed:true}; }
    if (action === 'navigate') return { ok: true };
    if (action === 'translate') return { text: 'fixture result' };
    if (action === 'saveAccount') store.saveAccount(input);
    else store.mutate(action, input);
    return state();
  });
  app.whenReady().then(async () => {
    win = new BrowserWindow({ width: 1380, height: 900, webPreferences: {
      preload: path.join(root, 'src/preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false
    } });
    await win.loadFile(path.join(root, 'src/renderer/index.html'));
  });
  app.on('window-all-closed', () => app.quit());
}

function bootstrap() {
  linkRuntime(path.join(root, 'runtime'), runtime);
  const entry = path.join(runtime, 'resources/app');
  fs.mkdirSync(entry, { recursive: true });
  fs.writeFileSync(path.join(entry, 'package.json'), JSON.stringify({ name: 'signal-renderer-fixture', version: '1.0.0', main: 'index.cjs' }));
  fs.writeFileSync(path.join(entry, 'index.cjs'), '(' + fixtureMain.toString() + ')(' + JSON.stringify(root) + ',' + JSON.stringify(output) + ');\n');
}

async function visible(locator) { await locator.waitFor({ state: 'visible' }); }
async function hidden(locator) { await locator.waitFor({ state: 'hidden' }); }
async function run() {
  bootstrap();
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await playwright._electron.launch({ executablePath: path.join(runtime, 'electron.exe'), env, timeout: 30000 });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(4000);
    const signalCard = page.getByTestId('platform-signal');
    const add = signalCard.locator('[data-add-platform=signal]');
    await visible(add);
    await app.evaluate(() => globalThis.fixture.setAvailable(false));
    await page.waitForFunction(() => document.querySelector('[data-add-platform=signal]').disabled);
    await app.evaluate(() => globalThis.fixture.setAvailable(true));
    await add.click();
    await visible(page.getByTestId('account-form'));
    for (const name of ['url', 'userAgent', 'proxyEnabled', 'selectorIncoming', 'muted']) assert.equal(await page.locator('#account-form [name="' + name + '"]').count(), 0);
    await page.getByTestId('account-name').fill('新增 Signal');
    await page.getByTestId('account-save').click();
    await hidden(page.getByTestId('account-form'));
    await visible(page.locator('#page-workspace'));
    const newAccount = await app.evaluate(() => globalThis.fixture.calls.find(x => x.action === 'saveAccount' && x.input.name === '新增 Signal').input);
    for (const key of ['url', 'userAgent', 'proxy', 'chatSelectors', 'muted']) assert.equal(Object.hasOwn(newAccount, key), false);
    checks.push('availability-gates-signal-and-native-account-omits-web-fields');

    const quickbar = page.locator('#translation-quickbar');
    if (!await quickbar.isVisible()) await page.locator('#toggle-translation-quickbar').click();
    await page.locator('#conversation-label').waitFor({ state: 'visible' });
    assert.match(await page.locator('#conversation-label').textContent(), /展示名 · 原生会话/);
    assert.match(await page.locator('#quick-language').textContent(), /再次发送/);
    await page.locator('#translation-scope').selectOption('conversation');
    await page.locator('#outgoing-to').selectOption('vi');
    await page.waitForFunction(async () => (await free.invoke('getState')).accounts.some(account => account.name === '新增 Signal' && account.chatSettings['fixture-chat']?.translation?.outgoingTo === 'vi'));
    checks.push('native-conversation-title-and-existing-translation-controls');

    const current = page.locator('[data-select-account][aria-current=true]');
    const menuCallStart = await app.evaluate(() => globalThis.fixture.calls.length);
    await current.click({ button: 'right' });
    // This renderer fixture selects the IPC result; the OS popup is covered by
    // native-menu unit tests and separately observed in the actual desktop.
    const menu = await app.evaluate(() => globalThis.fixture.nativeMenuReady);
    const flatten = items => items.flatMap(item => [item, ...(item.submenu ? flatten(item.submenu) : [])]);
    const items = flatten(menu.items);
    assert.match(items.find(item => item.id === 'menu-refresh').label, /重新启动 Signal/);
    for (const id of ['menu-home','menu-ip','menu-back','menu-reload-all','menu-toggle-translations','menu-environment-templates','menu-smart-reply','menu-diagnostics']) assert.equal(items.some(item => item.id === id),false);
    assert.ok(items.some(item => item.id === 'menu-manual-translation'));
    const menuCalls = await app.evaluate((_, start) => globalThis.fixture.calls.slice(start), menuCallStart);
    assert.equal(menuCalls.some(call => call.action === 'captureView' || call.action === 'showView' && call.input.visible === false),false);
    await app.evaluate(() => globalThis.fixture.chooseNativeMenu({id:'menu-manual-translation'}));
    await visible(page.locator('#translate-input'));
    checks.push('native-menu-keeps-independent-translation-and-removes-web-actions');

    const legacyId = await app.evaluate(() => globalThis.fixture.legacyId);
    await page.locator('[data-select-account="' + legacyId + '"]').click();
    await page.getByTestId('nav-settings').click();
    await visible(page.locator('#signal-account-tools'));
    await hidden(page.locator('.workspace-diagnostics'));
    await hidden(page.locator('.browser-toolbar'));
    await hidden(page.locator('#microphone-permissions'));
    await hidden(page.locator('#smart-reply'));
    await page.locator('#current-account-edit').click();
    const disableProxy = page.getByTestId('signal-disable-legacy-proxy');
    await visible(disableProxy);
    await page.getByTestId('account-save').click();
    await page.locator('#modal-error').waitFor({ state: 'visible' });
    assert.match(await page.locator('#modal-error').textContent(), /关闭.*代理/);
    await disableProxy.check();
    await page.getByTestId('account-save').click();
    await hidden(page.getByTestId('account-form'));
    const saved = await page.evaluate(async id => (await free.invoke('getState')).accounts.find(account => account.id === id), legacyId);
    assert.deepEqual(saved.proxy, { enabled: false, server: 'https://legacy.example:8080', username: 'fixture', hasPassword: true });
    checks.push('legacy-proxy-requires-explicit-disable-and-keeps-saved-configuration');

    await page.getByTestId('nav-settings').click();
    assert.match(await page.locator('#signal-session-status').textContent(), /已关联.*连接未验证/);
    await page.locator('#signal-restart').click();
    const restart = await app.evaluate(() => globalThis.fixture.calls.find(x => x.action === 'navigate'));
    assert.deepEqual(restart.input, { accountId: legacyId, command: 'reload' });
    await page.getByTestId('nav-ai').click();
    await visible(page.locator('[data-copy-ai]'));
    await hidden(page.locator('[data-fill-ai]'));
    const demoId = await app.evaluate(() => globalThis.fixture.demoId);
    await page.locator('[data-platform-family=demo]').click();
    await visible(page.locator('[data-select-account="' + demoId + '"]'));
    await page.getByTestId('nav-settings').click();
    await hidden(page.locator('#signal-account-tools'));
    await visible(page.locator('.browser-toolbar'));
    await visible(page.locator('#microphone-permissions'));
    await page.getByTestId('nav-ai').click();
    await visible(page.locator('[data-fill-ai]'));
    checks.push('native-restart-uses-reload-and-web-controls-return-on-web-account');
  } finally { await app.close(); }
}

run().then(() => {
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, checks, realSignalClient: false, realDataTouched: false }, null, 2));
  console.log(JSON.stringify({ passed: true, checks, output }));
}).catch(error => {
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: false, checks, error: error.stack }, null, 2));
  console.error(error);
  process.exitCode = 1;
});
