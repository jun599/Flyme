'use strict';
// Windows-only: real Flyme + managed Signal Desktop + official loopback Signal
// transport. Known public messages are confined to freshly paired mock devices.
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const { createRequire } = require('node:module'),
  { setTimeout: delay } = require('node:timers/promises'),
  { createHash } = require('node:crypto');
const { Store, PLATFORMS } = require('../src/core.cjs');
const { prepare, nativeState, runPowerShell } = require('./signal-desktop.cjs');
const root = path.resolve(__dirname, '..'),
  actualHelper = process.argv[2];
const base = path.join(root, 'output/signal-presentation-desktop');
fs.mkdirSync(base, { recursive: true });
const out = fs.mkdtempSync(path.join(base, 'run-')),
  file = path.join(out, 'results.json');
const results = { checks: [], mockNetwork: true, realUserData: false, output: out };
const save = () => fs.writeFileSync(file, JSON.stringify(results, null, 2));
const mark = (s) => {
  results.checks.push(s);
  console.log('PASS ' + s);
  save();
};
const wait = async (label, fn, ms = 45000) => {
  const end = Date.now() + ms;
  do {
    const v = await fn();
    if (v) return v;
    await delay(150);
  } while (Date.now() < end);
  throw Error('Timeout: ' + label);
};
let app, hostPage, fixture, server, parent;
const updateTest = ['--update-component', '--check-routing'].includes(process.argv[4])
  ? require('./helpers/signal-update-acceptance.cjs').createUpdateAcceptance(process.argv.slice(4),out)
  : null;
const disappearingGroup = process.argv[4] === '--disappearing-group'
  ? require('./helpers/signal-disappearing-group.cjs').createGroupAcceptance(out)
  : null;
const googleCooldown = process.argv[4] === '--google-cooldown';
const singleAccount = disappearingGroup || googleCooldown;
const bootstraps = [],
  peers = [],
  signals = {};
const invoke = (action, input = {}) => hostPage.evaluate(([a, i]) => free.invoke(a, i), [action, input]);
async function platformSelect(id) {
  const start = performance.now();
  const tab = hostPage.getByTestId('account-' + id);
  await tab.locator('.account-tab-name').click();
  await wait('tab selection ' + id, async () => (await invoke('getState')).selectedId === id);
  assert.equal(
    await hostPage.evaluate(() => viewPayload().visible),
    true,
    'selected workspace must request actual presentation',
  );
  return Math.round(performance.now() - start);
}
async function main() {
  assert.ok(
    path.isAbsolute(actualHelper) && fs.statSync(actualHelper).isFile(),
    'pass the built containment helper as an absolute path',
  );
  const m = JSON.parse(
    fs.readFileSync(process.argv[3] || path.join(root, 'runtime/signal/runtime.json'), 'utf8'),
  );
  const manifest = path.join(out, 'runtime.json');
  m.windowHost = actualHelper;
  fs.writeFileSync(manifest, JSON.stringify(m));
  fixture = prepare(manifest);
  const data = fixture.data,
    upstream = m.appDirectory;
  const upstreamPkg = path.join(upstream, 'package.json'),
    r = createRequire(upstreamPkg);
  const { Server, loadCertificates } = r('@signalapp/mock-server'),
    { Bootstrap } = r('tsx/cjs/api').require('./ts/test-mock/bootstrap.node.ts', upstreamPkg);
  const pw = r('playwright'),
    cdn3 = path.join(out, 'cdn3');
  fs.mkdirSync(cdn3);
  server = new Server({ cdn3Path: cdn3, updates2Path: path.join(upstream, 'ts/test-mock/updates-data') });
  await server.listen(0, '127.0.0.1');
  if (updateTest) updateTest.useSharedContact(server);
  const storage = new Store(path.join(data, 'state.json'), String, {
    platforms: PLATFORMS.map((p) => (p.id === 'signal' ? { ...p, available: true } : p)),
  });
  if (disappearingGroup) await disappearingGroup.configure(storage);
  const ids = {};
  if (updateTest && process.argv[4] === '--update-component') {
    storage.saveAccount({platform:'signal',name:'Closed production launch fixture',isOff:true});
    ids.closed = storage.state.accounts.at(-1).id;
  }
  for (const [alias, platform] of [
    ['web', 'whatsapp'],
    ['tg', 'telegram-z'],
    ['one', 'signal'],
    ['two', 'signal'],
  ]) {
    if (singleAccount && alias === 'two') continue;
    storage.saveAccount({
      platform,
      name: 'Switch verification ' + alias,
      translation: singleAccount && alias === 'one'
        ? { incoming: true, outgoing: false, group: true, from: 'en', to: 'zh' }
        : { incoming: false, outgoing: false },
    });
    ids[alias] = storage.state.selectedId;
  }
  storage.mutate('selectAccount', { id: ids.web });
  const emoji =
    process.env.FLYME_SIGNAL_TEST_EMOJI_INDEX ||
    path.join(root, 'output/signal-work-20261116/fixture-emoji-index-en.json');
  const url = 'https://localhost:' + server.address().port,
    clients = {};
  const signalAliases = singleAccount ? ['one'] : ['one', 'two'];
  for (const who of signalAliases) {
    const id = ids[who],
      dir = path.join(data, 'signal', createHash('sha256').update(id).digest('hex'));
    const resources = path.join(dir, 'optionalResources');
    fs.mkdirSync(resources, { recursive: true });
    fs.copyFileSync(emoji, path.join(resources, 'emoji-index-en.json'));
    fs.writeFileSync(path.join(dir, 'ephemeral.json'), JSON.stringify({ localeOverride: 'en' }));
    const bootstrap = new Bootstrap({
      server,
      linkedDevices: 0,
      contactCount: 1,
      contactNames: [updateTest ? updateTest.contactName : 'Flyme test ' + who],
    });
    bootstraps.push(bootstrap);
    await bootstrap.init();
    if (disappearingGroup) await disappearingGroup.createGroup(bootstrap, r('@signalapp/mock-server'));
    clients[id] = {
      ...(await loadCertificates()),
      ciMode: 'full',
      storageProfile: 'mock',
      buildExpiration: Date.now() + 86400000,
      serverUrl: url,
      storageUrl: url + '/storageService',
      resourcesUrl: url + '/updates2',
      sfuUrl: url + '/callingService',
      cdn: { 0: url, 2: url, 3: url + '/cdn3' },
      updatesEnabled: false,
      directoryCDSIUrl: url,
      directoryCDSIMRENCLAVE: '51133fecb3fa18aaf0c8f64cb763656d3272d9faaacdb26ae7df082e414fb142',
    };
    signals[id] = { bootstrap, dir };
  }
  const plan = path.join(out, 'plan.json');
  fs.writeFileSync(
    plan,
    JSON.stringify({ source: fixture.source, data, signalExecutable: m.executable, upstream, clients,
      ...(updateTest && { update: {...await updateTest.plan(),closedAccount:ids.closed} }) }),
  );
  const env = { ...process.env, FREE_REBUILD_DATA_DIR: data, FLYME_SWITCH_TEST_PLAN: plan };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await pw._electron.launch({
    executablePath: fixture.executable,
    args: [path.join(__dirname, 'fixtures/signal-switch-host.cjs')],
    env,
    timeout: 45000,
  });
  hostPage = await app.firstWindow();
  hostPage.setDefaultTimeout(10000);
  await hostPage.evaluate(() => {
    window.signalAcceptanceErrors = [];
    free.onView((payload) => {
      if (payload.error) window.signalAcceptanceErrors.push(payload.error);
    });
    free.onNotice((payload) => {
      if (payload.type === 'app-error') window.signalAcceptanceErrors.push(payload.error);
    });
  });
  assert.equal((await invoke('getState')).runtime.dataDir, data);
  parent = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.focus();
    return { pid: process.pid, handle: w.getNativeWindowHandle().readBigUInt64LE().toString() };
  });
  await hostPage.getByTestId('nav-workspace').click();
  for (const id of signalAliases.map(alias => ids[alias])) {
    const { dir, bootstrap } = signals[id];
    await platformSelect(id);
    const portFile = path.join(dir, 'DevToolsActivePort');
    const port = await wait('owned Signal debugging endpoint', () => {
      try {
        return Number(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0]);
      } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'EBUSY') return false;
        throw error;
      }
    });
    const browser = await pw.chromium.connectOverCDP('http://127.0.0.1:' + port);
    peers.push(browser);
    const page = await wait('owned Signal conversation window', () =>
      browser
        .contexts()[0]
        .pages()
        .find((p) => p.url().includes('background.html')),
    );
    const pid = await app.evaluate((e, id) => globalThis.switchTestBridge.registrations.get(id).pid, id);
    Object.assign(signals[id], { page, pid });
    // Let official provisioning, key upload and contact sync use the already
    // running client that Flyme owns, rather than launching another client.
    bootstrap.startApp = async () => ({
      getWindow: async () => page,
      waitForProvisionURL: () => page.evaluate(() => window.SignalCI.waitForEvent('provisioning-url')),
    });
    const closed = page.waitForEvent('close', { timeout: 90000 }).then(() => {
      throw new Error('Isolated Signal closed before official pairing completed');
    });
    await Promise.race([bootstrap.link(), closed]);
    // Provisioning can finish before the paired client has completed (or
    // retried) its optional history sync against the local mock server.
    const errorDialog = page.getByRole('alertdialog', { name: 'Error transferring your messages' });
    let retriedHistorySync = false;
    await wait('paired Signal chat list is ready', async () => {
      if (!retriedHistorySync && (await errorDialog.isVisible())) {
        retriedHistorySync = true;
        await errorDialog.getByRole('button', { name: 'Retry', exact: true }).click();
      }
      return page.locator('.module-SearchInput__container input').first().isVisible();
    });
    await wait(
      'Flyme sees linked account',
      async () => (await invoke('getState')).runtime.accountStates[id]?.state === 'running',
    );
    signals[id].handle = (
      await wait('paired Signal native window', () =>
        nativeState(parent).windows.find((w) => w.pid === pid && w.visible),
      )
    ).handle;
    mark('Official mock device linked inside Flyme: ' + (id === ids.one ? 'A' : 'B'));
  }
  const A = signals[ids.one],
    B = signals[ids.two];
  if (googleCooldown) {
    await require('./helpers/signal-google-cooldown.cjs').verifyGoogleCooldown({
      person: A, account: ids.one, app, wait, mark, results, out,
      visible: () => nativeState(parent).windows.some(w => w.pid === A.pid && w.visible),
    });
    return;
  }
  if (disappearingGroup) {
    await disappearingGroup.run({ person: A, account: ids.one, data, wait, mark, results,
      visible: () => nativeState(parent).windows.some(w => w.pid === A.pid && w.visible) });
    return;
  }
  if (updateTest) {
    await updateTest.run({ app,hostPage,ids,A,B,platformSelect,invoke,wait,mark,peers,pw,results,parent,nativeState });
    return;
  }
  // Preserve physical keyboard-focus evidence from an actual Win32 foreground
  // snapshot. Ignore the runner's own WebContents as a proxy for native focus.
  const visible = async (want, hidden) =>
    wait(
      'native foreground and hidden windows',
      () => {
        const s = nativeState(parent, { knownHandles: [A.handle, B.handle] }),
          visible = s.windows.filter((w) => w.visible).map((w) => w.pid);
        return (
          (!want || visible.includes(want)) &&
          hidden.every((pid) => s.tracked.some((w) => w.pid === pid && w.parked && !w.visible)) &&
          s
        );
      },
      20000,
    );
  await visible(B.pid, [A.pid]);
  await app.evaluate((e, id) => {
    const socket = globalThis.switchTestBridge.registrations.get(id).socket,
      send = socket.send.bind(socket),
      held = [];
    const probe = (globalThis.switchTestFault = { held, active: true });
    socket.send = (frame, ...args) => {
      const msg = JSON.parse(frame);
      if (probe.active && msg.type === 'presentation') {
        held.push(() => send(frame, ...args));
        return;
      }
      return send(frame, ...args);
    };
    probe.release = () => {
      probe.active = false;
      for (const dispatch of held.splice(0)) dispatch();
    };
  }, ids.one);
  const stalled = platformSelect(ids.one).then(
    () => true,
    () => false,
  );
  await wait('A display command held', () => app.evaluate(() => globalThis.switchTestFault.held.length));
  await delay(6200);
  const selectB = Date.now();
  await platformSelect(ids.two);
  await visible(B.pid, [A.pid]);
  results.delayedPresentationSwitchMs = Date.now() - selectB;
  mark('Flyme selects real Signal B after A misses the old five-second deadline');
  for (const [platform, id] of [
    ['WhatsApp', ids.web],
    ['Telegram A', ids.tg],
  ]) {
    const elapsed = await platformSelect(id);
    const guest = await wait(platform + ' real guest navigation', async () => {
      const urls = await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].contentView.children.map((v) => v.webContents?.getURL() || ''),
      );
      const url = urls.length === 1 && urls[0];
      return (
        (platform === 'WhatsApp'
          ? /^https:\/\/web\.whatsapp\.com\//
          : /^https:\/\/web\.telegram\.org\/a\//
        ).test(url) && url
      );
    });
    await visible(null, [A.pid, B.pid]);
    results[platform] = { tabSelectedMs: elapsed, guest };
    mark(platform + ' guest attached with both native Signal windows hidden');
  }
  const text = 'Flyme background delivery ' + Date.now();
  await A.bootstrap.contacts[0].sendText(A.bootstrap.desktop, text, { timestamp: Date.now() });
  await wait(
    'A unread from background receipt',
    async () => (await invoke('getState')).runtime.nativeUnread[ids.one]?.count === 1,
  );
  mark('Encrypted Signal message delivered to hidden A and Flyme unread increased');
  await platformSelect(ids.two);
  await visible(B.pid, [A.pid]);
  const contactRow = (person) =>
    person.page.locator('#LeftPane').getByTestId(person.bootstrap.contacts[0].device.aci);
  const nativeInput = (target, mode, point = {}) => {
    return runPowerShell(
      fs.readFileSync(path.join(__dirname, 'fixtures/signal-presentation-input.ps1'), 'utf8'),
      {
        FLYME_TEST_INPUT_HWND: target.handle,
        FLYME_TEST_INPUT_PID: String(target.pid),
        FLYME_TEST_INPUT_MODE: mode,
        FLYME_TEST_PARENT_PID: String(parent.pid),
        FLYME_TEST_INPUT_X: String(point.x),
        FLYME_TEST_INPUT_Y: String(point.y),
        FLYME_TEST_INNER_HEIGHT: String(point.height),
      },
    );
  };
  const physical = (person, state, mode, point) => {
    const child = state.windows.find((w) => w.pid === person.pid && w.visible);
    assert.ok(child, 'test client must be visible for physical input');
    return nativeInput(child, mode, point);
  };
  const center = (locator) =>
    locator.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, height: window.innerHeight };
    });
  const search = (person) => person.page.locator('.module-SearchInput__container input').first();
  async function clickSearch(person, other, windowState) {
    const point = await center(search(person));
    physical(person, windowState || (await visible(person.pid, [other.pid])), 'click', point);
    await wait(
      'physical search box activation',
      () => search(person).evaluate((el) => el === document.activeElement),
      3000,
    );
  }
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setAlwaysOnTop(true);
    w.show();
    w.moveTop();
    w.focus();
  });
  await delay(250);
  results.physicalBefore = nativeState(parent, { identifyForegroundProcess: true }).foreground;
  results.expected = { host: parent.pid, A: A.pid, B: B.pid };
  save();
  await clickSearch(B, A);
  const editor = search(B);
  physical(B, await visible(B.pid, [A.pid]), 'key');
  await wait('real key reaches B', async () => (await editor.inputValue()) === 'q');
  const before = await visible(B.pid, [A.pid]);
  results.focusBefore = before.focusPid;
  await app.evaluate(() => globalThis.switchTestFault.release());
  await stalled;
  await delay(600);
  const after = await visible(B.pid, [A.pid]);
  results.focusAfter = after.focusPid;
  assert.equal((await invoke('getState')).selectedId, ids.two);
  assert.equal(before.focusPid, B.pid, 'native keyboard focus on B before delayed A reply');
  assert.equal(after.focusPid, B.pid, 'delayed A show must not take B native keyboard focus');
  physical(B, after, 'key');
  await wait('second real key reaches B', async () => (await editor.inputValue()) === 'qq');
  mark('Late presentation cannot cover B or take keyboard; real Windows keypresses reach B before and after');
  await platformSelect(ids.one);
  await visible(A.pid, [B.pid]);
  assert.equal(
    await app.evaluate((e, id) => globalThis.switchTestBridge.registrations.get(id).pid, ids.one),
    A.pid,
  );
  await contactRow(A).click();
  await A.page
    .locator('.module-timeline__messages__container')
    .getByText(text, { exact: true })
    .first()
    .waitFor({ timeout: 20000 });
  mark('Returning to the same Signal A shows the exact message received while hidden');
  await B.page.evaluate(() => {
    window.flymeTestInputTimes = {};
    for (const type of ['pointerdown', 'focusin', 'keydown', 'input'])
      document.addEventListener(
        type,
        (event) => {
          if (event.isTrusted) window.flymeTestInputTimes[type] = Date.now();
        },
        true,
      );
  });
  await clickSearch(A, B);
  assert.equal((await visible(A.pid, [B.pid])).focusPid, A.pid, 'A owns real keyboard before its GUI stops');
  const tabB = hostPage.getByTestId('account-' + ids.two).locator('.account-tab-name');
  const tabPoint = await center(tabB);
  await tabB.evaluate((el) => {
    el.addEventListener(
      'pointerdown',
      () => {
        window.stallTabPointer = Date.now();
      },
      { once: true },
    );
  });
  async function stallFocusedA() {
    const dir = fs.mkdtempSync(path.join(out, 'stall-'));
    const marker = (name) => path.join(dir, 'switch-test-' + name);
    const stallScript =
      "$ProgressPreference='SilentlyContinue'\n" +
      fs.readFileSync(path.join(__dirname, 'fixtures/signal-presentation-stall.ps1'), 'utf8');
    const stall = require('node:child_process').spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(stallScript, 'utf16le').toString('base64'),
      ],
      {
        stdio: 'inherit',
        windowsHide: true,
        env: {
          ...process.env,
          FLYME_TEST_INPUT_PID: String(A.pid),
          FLYME_TEST_PARENT_PID: String(parent.pid),
          FLYME_TEST_SIGNAL_EXE: m.executable,
          FLYME_TEST_INPUT_HWND: (await visible(A.pid, [B.pid])).windows.find((w) => w.pid === A.pid).handle,
          FLYME_TEST_DIR: dir,
        },
      },
    );
    const stallExit = new Promise((resolve) => stall.once('exit', resolve));
    await wait('A main thread stopped', () => {
      assert.equal(stall.exitCode, null, 'controlled GUI stop helper exited before startup');
      return fs.existsSync(marker('stall-start'));
    });
    const start = Number(fs.readFileSync(marker('stall-start'), 'utf8'));
    return { marker, start, stallExit };
  }
  const { marker, start, stallExit } = await stallFocusedA();
  results.hungTabInjectionMs = nativeInput(parent, 'host-tab', tabPoint) - start;
  await wait('physical Flyme B tab selected', async () => (await invoke('getState')).selectedId === ids.two);
  results.hungTabReceivedMs = (await hostPage.evaluate(() => window.stallTabPointer)) - start;
  const bState = await visible(B.pid, [A.pid]);
  results.hungSwitchMs = Date.now() - start;
  results.hungVisibleFocusPid = bState.focusPid;
  save();
  assert.equal(fs.existsSync(marker('stall-end')), false, 'B must become visible while A GUI is still hung');
  await clickSearch(B, A, bState);
  results.physicalClickDoneMs = Date.now() - start;
  const bInputState = await visible(B.pid, [A.pid]);
  results.hungBeforeKeyFocusPid = bInputState.focusPid;
  results.keyStartedMs = Date.now() - start;
  results.hungKeyInjectionMs = physical(B, bInputState, 'key') - start;
  results.keyIssuedMs = Date.now() - start;
  await wait('input reaches B before A recovers', async () => (await editor.inputValue()) === 'qqq');
  results.hungInputMs = Date.now() - start;
  save();
  await wait('A main thread resumed', () => fs.existsSync(marker('stall-end')));
  assert.equal(await stallExit, 0);
  results.hungDurationMs = Number(fs.readFileSync(marker('stall-end'), 'utf8')) - start;
  results.focusAfterStall = (await visible(B.pid, [A.pid])).focusPid;
  const inputTimes = await B.page.evaluate(() => window.flymeTestInputTimes);
  results.hungDOMEventsMs = Object.fromEntries(
    Object.entries(inputTimes).map(([kind, at]) => [kind, at - start]),
  );
  save();
  assert.equal(results.focusAfterStall, B.pid);
  assert.ok(
    results.hungDOMEventsMs.input >= 0 && results.hungDOMEventsMs.input < results.hungDurationMs,
    'The Windows key must reach B before A recovers',
  );
  assert.equal(
    await app.evaluate((e, id) => globalThis.switchTestBridge.registrations.get(id).pid, ids.one),
    A.pid,
  );
  mark(
    'B displays and accepts a real key during a measured main-thread stall in focused A; resumed A stays hidden',
  );
  await platformSelect(ids.one);
  const tabA = hostPage.getByTestId('account-' + ids.one).locator('.account-tab-name');
  await app.evaluate(({ Menu }) => {
    const original = Menu.prototype.popup;
    Menu.prototype.popup = function (...args) {
      Menu.prototype.popup = original;
      this.once('menu-will-show', () => {
        globalThis.acceptanceMenuShown = true;
      });
      return original.apply(this, args);
    };
  });
  await tabA.click({ button: 'right' });
  await wait('Flyme native account menu', () => app.evaluate(() => globalThis.acceptanceMenuShown === true));
  await visible(A.pid, [B.pid]);
  const serial = await hostPage.evaluate(() => contextMenu?.native && contextMenu.serial);
  assert.ok(Number.isSafeInteger(serial));
  assert.equal((await invoke('closeNativeContextMenu', { serial })).closed, true);
  await wait('native menu dismissed', () => hostPage.evaluate(() => !contextMenu));
  await visible(A.pid, [B.pid]);
  await hostPage.getByTestId('nav-settings').click();
  await visible(null, [A.pid, B.pid]);
  await hostPage.getByTestId('nav-workspace').click();
  const returned = await visible(A.pid, [B.pid]);
  assert.equal(returned.windows.find((w) => w.pid === A.pid).handle, A.handle);
  await clickSearch(A, B, returned);
  const previous = await search(A).inputValue();
  physical(A, await visible(A.pid, [B.pid]), 'key');
  await wait(
    'physical input after restoring A',
    async () => (await search(A).inputValue()) === previous + 'q',
  );
  mark('Account context menu and settings round trip restore original A HWND, focus and native input');
  const rail = hostPage.locator('#sidebar-apps [data-platform-family="whatsapp"]');
  const railPoint = await center(rail);
  // The platform rail uses selectPlatform and rebuilds the workspace. In
  // particular, a selected tab alone does not prove the web guest is attached.
  const guestId = await app.evaluate(({ webContents }) => webContents.getAllWebContents()
    .find(w => /^https:\/\/web\.whatsapp\.com\//.test(w.getURL()))?.id);
  assert.ok(guestId, 'expected the previously opened isolated WhatsApp guest');
  assert.equal((await visible(A.pid, [B.pid])).focusPid, A.pid);
  const longStall = await stallFocusedA();
  await delay(6200);
  const injected = nativeInput(parent, 'host-tab', railPoint);
  assert.ok(injected - longStall.start >= 6000, 'Signal must already be unresponsive at the click');
  await wait('WhatsApp sidebar selection', async () => (await invoke('getState')).selectedId === ids.web);
  const webBounds = await wait('the same WhatsApp web view is attached', () => app.evaluate(({ BrowserWindow }, id) => {
    const children = BrowserWindow.getAllWindows()[0].contentView.children;
    return children.length === 1 && children[0].webContents.id === id && children[0].getBounds();
  }, guestId));
  await visible(null, [A.pid, B.pid]);
  await app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript(
    "document.addEventListener('pointerdown', event => {if (event.isTrusted) window.switchTestPointerAt=Date.now();}, {capture:true,once:true});"
  ), guestId);
  nativeInput(parent, 'click', { x: webBounds.x + 3, y: webBounds.y + 3, height: railPoint.height });
  const clickedAt = await wait('physical mouse click reaches the isolated web guest', () =>
    app.evaluate(({ webContents }, id) => webContents.fromId(id).executeJavaScript('window.switchTestPointerAt'), guestId));
  assert.deepEqual(await hostPage.evaluate(() => window.signalAcceptanceErrors.filter(s => /Signal.*超时/.test(s))), []);
  assert.equal(await longStall.stallExit, 0);
  assert.ok(clickedAt >= injected && clickedAt < Number(fs.readFileSync(longStall.marker('stall-end'), 'utf8')),
    'The physical pointer must reach the web guest before Signal resumes');
  results.hungSidebar = { stallBeforeClickMs: injected - longStall.start, clickToWebPointerMs: clickedAt - injected };
  mark('Physical WhatsApp sidebar click reattaches the isolated web guest while focused Signal A remains hung past five seconds');

}
(async () => {
  try {
    await main();
    results.passed = true;
  } catch (e) {
    if (hostPage && !hostPage.isClosed()) {
      results.hostErrors = await hostPage.evaluate(() => window.signalAcceptanceErrors).catch(() => []);
    }
    results.error = e.stack;
    console.error(e);
    process.exitCode = 1;
  } finally {
    save();
    if (app) await app.close();
    for (const b of peers) await b.close().catch(() => {});
    for (const b of bootstraps) await b.teardown();
    if (server) await server.close();
    if (updateTest) await updateTest.close();
    if (disappearingGroup) await disappearingGroup.close();
    save();
    console.log('Evidence: ' + file);
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
