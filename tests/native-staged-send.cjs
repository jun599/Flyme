'use strict';
// Prepare by default; --run consumes that exact preparation without refreshing
// hashes. Actual production host/Bridge/preload/renderer, authored pages only.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const base = path.join(root, 'output/switch-message-performance/run-yVJwA9/native-staged-send');
const preparationFile = path.join(base, 'prepared.json');
const platforms = ['whatsapp', 'whatsapp-pure', 'telegram-k', 'telegram-z'];
const scope = 'Actual production main/Bridge/preload/renderer with authored WA/TG documents and a loopback OpenAI-format service. No original Free, real profile, remote service or real platform send.';
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(file) : [path.relative(root, file).replaceAll('\\', '/')];
  });
}
const tracked = [...sourceFiles(path.join(root, 'src')), 'package.json', 'runtime/electron.exe', 'runtime/resources/app/index.cjs', 'runtime/resources/app/package.json', 'tests/native-staged-send.cjs', 'tests/fixtures/native-staged-send.cjs', 'tests/fixtures/wa-current.html', 'tests/fixtures/chat-page.html'].sort();
const identities = () => Object.fromEntries(tracked.map(file => [file, hash(fs.readFileSync(path.join(root, file)))]));
fs.mkdirSync(base, { recursive: true });
if (!process.argv.includes('--run')) {
  const prepared = { preparedAt: new Date().toISOString(), sourceBefore: identities(), platforms, scope, uiStarted: false };
  fs.writeFileSync(preparationFile, JSON.stringify(prepared, null, 2) + '\n');
  console.log(JSON.stringify({ prepared: true, preparationFile, ...prepared }, null, 2));
  return;
}
const prepared = JSON.parse(fs.readFileSync(preparationFile, 'utf8'));
assert.deepEqual(identities(), prepared.sourceBefore, 'Sources changed after preparation; prepare again before any UI launch');
assert.deepEqual(prepared.platforms, platforms);
const fixtureHTML = require('./fixtures/native-staged-send.cjs');
let pw;
try { pw = require('playwright'); }
catch { pw = require(process.env.FREE_PLAYWRIGHT_PATH || 'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'); }

const directory = fs.mkdtempSync(path.join(base, 'run-'));
const profile = path.join(directory, 'profile');
fs.mkdirSync(profile);
const report = { passed: false, scope, directory, profile, sourceBefore: prepared.sourceBefore, checks: [], requests: [], blocked: [], pageErrors: [], guests: [], process: null, launcher: null, cleanup: { closedNormally: false, pidExited: false, actualMainPidExited: false }, realDataTouched: false, originalExecuted: false, realMessagesSent: false, productionBridgeMocked: false, cacheSeeded: false };
const exitEvidenceFile = path.join(directory, 'actual-main-exit.json');
let app, desktop, guest, server, child, cdp, nativeFaultInstalled = false, nativeFaultReportKey, mode = 'normal', held = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label, timeout = 12000) {
  for (const end = Date.now() + timeout; Date.now() < end;) {
    const value = await fn();
    if (value) return value;
    await wait(25);
  }
  throw Error(label + ' timed out');
}
function pass(label) { report.checks.push(label); console.log('PASS ' + label); }
function processExists(pid) {
  assert.ok(Number.isSafeInteger(pid) && pid > 0, 'A recorded process ID must be valid');
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}
function cleanEnv() {
  const env = {};
  for (const key of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'COMSPEC', 'PATHEXT', 'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER', 'NUMBER_OF_PROCESSORS', 'OS', 'USERNAME', 'USERDOMAIN', 'HOMEDRIVE', 'HOMEPATH']) if (process.env[key] !== undefined) env[key] = process.env[key];
  const windows = env.SystemRoot || env.WINDIR || 'C:\\Windows';
  env.PATH = [path.join(windows, 'System32'), windows].join(path.delimiter);
  env.FREE_REBUILD_DATA_DIR = profile;
  return env;
}
const state = () => desktop.evaluate(() => free.invoke('getState'));
const events = () => desktop.evaluate(() => window.__nativeStageEvents);
const snapshot = () => guest.evaluate(() => nativeStageFixture.snapshot());
const editor = () => guest.locator('[contenteditable="true"]').first();
const sendButton = () => guest.locator('#main footer button[aria-label="发送"], .chat-input .btn-send.send, .middle-column-footer .send.Button').first();
async function trigger(kind) { if (kind === 'enter') await editor().press('Enter'); else await sendButton().click(); }
async function noModal() {
  assert.equal(await desktop.getByTestId('chat-confirm-dialog').count(), 0, 'No send confirmation dialog');
  assert.equal(await desktop.locator('#modal').evaluate(node => node.open), false, 'No active modal');
  assert.deepEqual(await desktop.evaluate(() => window.__nativeStageModals), [], 'No transient modal during native send');
}
async function ready(original) {
  const event = await until(async () => (await events()).findLast(value => value.original === original && value.stage === 'ready'), 'real stage acknowledgement for ' + original);
  assert.equal(event.stagedNative, true);
  assert.equal(event.inputMode, 'native');
  assert.equal(event.automatic, false);
  await until(async () => (await snapshot()).draft === event.text, 'actual native translated draft');
  await noModal();
  return event;
}
function release() { const pending = held; held = []; for (const respond of pending) respond(); }
async function cancellation(original) { return until(async () => (await events()).findLast(value => value.original === original && ['cancelled', 'cancel-failed'].includes(value.stage)), 'request invalidation for ' + original); }
async function heldStart(original) {
  mode = 'hold';
  const before = report.requests.length;
  await editor().fill(original);
  await trigger('enter');
  await until(() => report.requests.length === before + 1, 'one held loopback request');
  return before;
}
async function focusGuest(accountId, platform) {
  await desktop.evaluate(id => free.invoke('selectAccount', { id }), accountId);
  await desktop.getByTestId('nav-workspace').click();
  await until(async () => {
    const value = await desktop.evaluate(() => currentView.chatStatus);
    return value?.adapter === platform && value.canCompose && value.conversationKey;
  }, 'real identified guest ' + platform);
  const details = await app.evaluate(({ BrowserWindow, WebContentsView }) => {
    const host = BrowserWindow.getAllWindows()[0];
    const views = host.contentView.children.filter(view => view instanceof WebContentsView);
    if (views.length !== 1) throw Error('Expected exactly one attached production guest');
    host.show(); host.focus();
    const view = views[0], wc = view.webContents, preferences = wc.getLastWebPreferences();
    wc.focus();
    return { id: wc.id, sessionStoragePath: wc.session.storagePath, preferences: { nodeIntegration: preferences.nodeIntegration, contextIsolation: preferences.contextIsolation, sandbox: preferences.sandbox }, bounds: view.getBounds(), backgroundThrottling: wc.getBackgroundThrottling() };
  });
  assert.deepEqual(details.preferences, { nodeIntegration: false, contextIsolation: true, sandbox: true });
  assert.equal(path.basename(details.sessionStoragePath), 'free-rebuild-' + accountId);
  assert.equal(path.relative(path.join(profile, 'browser'), details.sessionStoragePath).startsWith('..'), false);
  assert.ok(details.bounds.width > 0 && details.bounds.height > 0);
  await until(async () => { const value = await snapshot(); return value.focused && value.visible === 'visible'; }, 'visible and focused native fixture');
  return details;
}
async function installNativeFault(reportKey, guestId, scope) {
  assert.equal(nativeFaultInstalled, false, 'Only one owned native fault may be installed at a time');
  report[reportKey] = { controlledFault: true, scope, guestId };
  await app.evaluate(({ webContents }, id) => {
    const wc = webContents.fromId(id);
    if (!wc || wc.isDestroyed() || globalThis.__nativeStageFault) throw Error('Owned native fault target unavailable');
    const gate = { wc, original: wc.insertText, delayedCalls: 0, delegatedCalls: 0, settledCalls: 0, texts: [] };
    const held = new Promise(resolve => { gate.release = resolve; });
    gate.wrapped = async function (text) {
      gate.texts.push(text);
      if (!gate.delayedCalls) { gate.delayedCalls++; await held; }
      gate.delegatedCalls++;
      try { return await gate.original.call(wc, text); }
      finally { gate.settledCalls++; }
    };
    wc.insertText = gate.wrapped;
    globalThis.__nativeStageFault = gate;
  }, guestId);
  nativeFaultInstalled = true;
  nativeFaultReportKey = reportKey;
}
async function releaseNativeFault(restore = false) {
  if (!nativeFaultInstalled) return;
  const details = await app.evaluate(async (_electron, restore) => {
    const gate = globalThis.__nativeStageFault;
    if (!gate) throw Error('Owned native fault gate disappeared');
    gate.release();
    if (restore) {
      if (gate.wc.insertText !== gate.wrapped) throw Error('Owned insertText wrapper changed unexpectedly');
      gate.wc.insertText = gate.original;
      delete globalThis.__nativeStageFault;
    }
    return { guestId: gate.wc.id, delayedCalls: gate.delayedCalls, delegatedCalls: gate.delegatedCalls, settledCalls: gate.settledCalls, texts: [...gate.texts], restored: restore };
  }, restore);
  report[nativeFaultReportKey] = { ...report[nativeFaultReportKey], ...details };
  if (restore) { nativeFaultInstalled = false; nativeFaultReportKey = undefined; }
}

(async () => {
  try {
    server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', chunk => { raw += chunk; if (raw.length > 256000) req.destroy(Error('Authored request size bound')); });
      req.on('error', error => report.pageErrors.push('Local mock request: ' + error.message));
      req.on('end', () => {
        try {
          assert.equal(req.url, '/v1/chat/completions');
          const body = JSON.parse(raw), original = body.messages.at(-1).content;
          assert.ok(original.includes('公开') || original.includes('中文'), 'Only authored source text reaches the local provider');
          const entry = { original, index: report.requests.length + 1, mode, responseAttempted: false };
          report.requests.push(entry);
          const respond = () => {
            entry.responseAttempted = true;
            entry.responseAlreadyDestroyed = res.destroyed;
            if (res.destroyed) return;
            res.setHeader('Content-Type', 'application/json');
            if (entry.mode === 'fail') { res.writeHead(503); res.end('{"error":{"message":"Public fixture unavailable"}}'); }
            else res.end(JSON.stringify({ choices: [{ message: { content: entry.mode === 'han' ? '公开仍含汉字' : 'Prepared public English ' + entry.index } }] }));
          };
          if (entry.mode === 'hold') held.push(respond); else respond();
        } catch (error) {
          report.pageErrors.push('Local mock payload: ' + error.message);
          if (!res.destroyed) { res.writeHead(400); res.end('{}'); }
        }
      });
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    report.launchStartedAt = new Date().toISOString();
    app = await pw._electron.launch({ executablePath: path.join(root, 'runtime/electron.exe'), cwd: root, env: cleanEnv(), args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'], timeout: 30000 });
    child = app.process();
    report.launcher = { pid: child.pid, runnerPid: process.pid, spawnfile: child.spawnfile, spawnargs: child.spawnargs, connectedAt: new Date().toISOString(), events: [] };
    child.on('exit', (code, signal) => report.launcher.events.push({ event: 'exit', code, signal, at: new Date().toISOString() }));
    child.on('close', (code, signal) => report.launcher.events.push({ event: 'close', code, signal, at: new Date().toISOString() }));
    desktop = await app.firstWindow();
    desktop.on('pageerror', error => report.pageErrors.push(error.message));
    await desktop.getByTestId('platform-demo').waitFor();
    report.process = await app.evaluate(({ app }, expectedMain) => {
      const mainModule = process.mainModule;
      const path = mainModule.require('node:path'), fs = mainModule.require('node:fs'), crypto = mainModule.require('node:crypto'), matches = [], seen = new Set();
      function visit(module) {
        if (!module || seen.has(module)) return;
        seen.add(module);
        if (module.filename && path.resolve(module.filename).toLowerCase() === path.resolve(expectedMain).toLowerCase()) matches.push({ filename: module.filename, loaded: module.loaded, sha256: crypto.createHash('sha256').update(fs.readFileSync(module.filename)).digest('hex') });
        for (const child of module.children || []) visit(child);
      }
      visit(mainModule);
      return { pid: process.pid, ppid: process.ppid, execPath: process.execPath, execSha256: crypto.createHash('sha256').update(fs.readFileSync(process.execPath)).digest('hex'), argv: process.argv, execArgv: process.execArgv, profile: process.env.FREE_REBUILD_DATA_DIR, versions: process.versions, appPath: app.getAppPath(), userData: app.getPath('userData'), isPackaged: app.isPackaged, metrics: app.getAppMetrics().map(value => ({ pid: value.pid, type: value.type })), main: matches };
    }, path.join(root, 'src/main.cjs'));
    assert.ok(Number.isSafeInteger(report.process.pid) && report.process.pid > 0);
    // Playwright 1.62.1 uses shell:true on Windows. Its process() is the cmd
    // launcher; the real main must be that process or its direct child.
    assert.ok(report.process.pid === child.pid || report.process.ppid === child.pid, 'Actual Electron main must be the launcher or its direct child');
    assert.ok(report.process.metrics.some(value => value.pid === report.process.pid && value.type === 'Browser'), 'Actual PID must be this app\'s Browser process');
    assert.equal(path.resolve(report.process.execPath).toLowerCase(), path.join(root, 'runtime/electron.exe').toLowerCase());
    assert.equal(report.process.execSha256, prepared.sourceBefore['runtime/electron.exe']);
    assert.equal(path.resolve(report.process.appPath), path.join(root, 'runtime/resources/app'));
    assert.equal(path.resolve(report.process.profile), profile);
    assert.equal(path.resolve(report.process.userData), path.join(profile, 'browser'));
    assert.deepEqual(report.process.main.map(value => ({ loaded: value.loaded, sha256: value.sha256 })), [{ loaded: true, sha256: prepared.sourceBefore['src/main.cjs'] }]);
    assert.equal(path.resolve((await state()).runtime.dataDir), profile);
    assert.equal((await state()).accounts.length, 0);
    report.ownership = { verified: true, relationship: report.process.pid === child.pid ? 'same-process' : 'direct-launcher-child', launcherPid: child.pid, mainPid: report.process.pid, mainPpid: report.process.ppid, profile };
    await app.evaluate(({ app }, exitFile) => {
      const fs = process.mainModule.require('node:fs');
      const evidence = { pid: process.pid, ppid: process.ppid, profile: process.env.FREE_REBUILD_DATA_DIR, events: [] };
      const write = () => fs.writeFileSync(exitFile, JSON.stringify(evidence, null, 2) + '\n');
      app.once('will-quit', () => { evidence.events.push({ event: 'will-quit', at: new Date().toISOString() }); write(); });
      process.once('exit', code => { evidence.events.push({ event: 'exit', code, at: new Date().toISOString() }); write(); });
    }, exitEvidenceFile);
    report.exitEvidenceInstalled = true;
    pass('actual-main-runtime-and-empty-private-profile-verified-before-account-creation');
    await desktop.evaluate(() => {
      window.__nativeStageEvents = []; window.__nativeStageModals = [];
      free.onChat(value => window.__nativeStageEvents.push(value));
      const modal = document.querySelector('#modal');
      new MutationObserver(() => { if (modal.open) window.__nativeStageModals.push({ testId: modal.dataset.testid || '', at: performance.now() }); }).observe(modal, { attributes: true, childList: true, subtree: true });
    });
    await app.context().route('**/*', route => {
      const request = route.request(), url = new URL(request.url());
      if (['file:', 'data:', 'blob:', 'about:'].includes(url.protocol)) return route.continue();
      if (request.resourceType() === 'document' && request.method() === 'GET' && ['https://web.whatsapp.com', 'https://web.telegram.org'].includes(url.origin)) {
        const platform = url.origin === 'https://web.whatsapp.com' ? 'whatsapp' : url.searchParams.get('platform');
        assert.ok(platforms.includes(platform));
        return route.fulfill({ status: 200, contentType: 'text/html;charset=utf-8', body: fixtureHTML(platform) });
      }
      report.blocked.push({ origin: url.origin, type: request.resourceType() });
      return route.abort('blockedbyclient');
    });
    await desktop.evaluate(endpoint => free.invoke('saveSettings', { confirmSend: true, clientCloseType: 2, doubleInput: false, historyTranslation: false, messageSound: false, messageNotice: 'off', tgChinese: false, translation: { provider: 'openai', endpoint, model: 'public-native-stage', apiKey: 'public-isolated-native-test' } }), 'http://127.0.0.1:' + server.address().port + '/v1');
    const accounts = [];
    for (const platform of platforms) {
      mode = 'normal';
      const beforePages = new Set(app.context().pages());
      const url = platform.startsWith('whatsapp') ? 'https://web.whatsapp.com/' : 'https://web.telegram.org/' + (platform === 'telegram-k' ? 'k' : 'z') + '?platform=' + platform;
      await desktop.evaluate(({ platform, url }) => free.invoke('saveAccount', { platform, url, name: 'Public native ' + platform, translation: { incoming: false, outgoing: true, to: 'zh', outgoingTo: 'en', prohibitChinese: true, group: false } }), { platform, url });
      const accountId = (await state()).selectedId;
      accounts.push({ id: accountId, platform });
      await desktop.getByTestId('nav-workspace').click();
      guest = await until(() => app.context().pages().find(value => !beforePages.has(value) && !value.isClosed()), 'new production guest');
      guest.on('pageerror', error => report.pageErrors.push(error.message));
      await guest.waitForFunction(() => !!window.nativeStageFixture);
      report.guests.push({ platform, accountId, ...(await focusGuest(accountId, platform)) });
      for (const kind of ['enter', 'click']) {
        const confirmSend = kind === 'enter';
        await desktop.evaluate(confirmSend => free.invoke('saveSettings', { confirmSend }), confirmSend);
        assert.equal((await state()).settings.confirmSend, confirmSend);
        const original = '公开 ' + platform + ' ' + kind + ' 中文首步';
        const start = await snapshot(), before = report.requests.length;
        await editor().fill(original); await trigger(kind);
        const event = await ready(original);
        assert.equal(report.requests.length, before + 1);
        assert.deepEqual((await snapshot()).sent, start.sent);
        const expected = kind === 'click' ? 'User edited public ' + platform + ' translation' : event.text;
        if (kind === 'click') await editor().fill(expected);
        await trigger(kind);
        await until(async () => (await snapshot()).sent.length === start.sent.length + 1, 'second gesture submits once');
        await wait(100);
        assert.equal((await snapshot()).sent.at(-1), expected);
        assert.equal((await snapshot()).sent.length, start.sent.length + 1);
        assert.equal(report.requests.length, before + 1);
        await noModal();
        pass(platform + '-' + kind + '-first-only-fills-second-sends-current-text-once-confirmSend-' + confirmSend);
      }
      for (const [index, text] of ['Hello public native', '123456', '😀'].entries()) {
        const before = report.requests.length, start = await snapshot();
        await editor().fill(text); await trigger(index % 2 ? 'click' : 'enter');
        await until(async () => (await snapshot()).sent.length === start.sent.length + 1, 'non-Han native submission');
        assert.equal((await snapshot()).sent.at(-1), text);
        assert.equal(report.requests.length, before);
      }
      pass(platform + '-ASCII-numbers-emoji-native-direct-with-zero-sending-translation-API');
      if (platform === 'telegram-k') {
        const translation = { incoming: false, outgoing: true, to: 'zh', outgoingTo: 'en', prohibitChinese: false, group: false };
        await desktop.evaluate(({ id, translation }) => free.invoke('saveAccount', { id, translation }), { id: accountId, translation });
        const original = 'https://example.invalid/公开中文', before = report.requests.length, start = await snapshot();
        await editor().fill(original); await trigger('enter'); await ready(original);
        assert.deepEqual((await snapshot()).sent, start.sent);
        assert.equal(report.requests.length, before + 1, 'Han URL is translated even with the Han sending prohibition disabled');
        await trigger('enter');
        await until(async () => (await snapshot()).sent.length === start.sent.length + 1, 'Han URL second native gesture');
        assert.equal(report.requests.length, before + 1);
        await desktop.evaluate(({ id, translation }) => free.invoke('saveAccount', { id, translation }), { id: accountId, translation: { ...translation, prohibitChinese: true } });
        pass('TG-K-Han-URL-still-takes-two-steps-with-prohibitChinese-disabled');
      }
      const original = '公开 ' + platform + ' 慢翻译编辑原文';
      await heldStart(original);
      const sent = (await snapshot()).sent.length;
      await editor().fill('Changed public draft while translating');
      await cancellation(original);
      mode = 'normal'; release(); await wait(150);
      assert.equal((await snapshot()).draft, 'Changed public draft while translating');
      assert.equal((await snapshot()).sent.length, sent);
      pass(platform + '-source-edit-invalidates-held-translation-and-late-service-response-cannot-overwrite');
    }

    // Remaining protocol transitions use the final TG Z guest; the four real
    // adapters, two distinct native gestures, and source edits were checked above.
    mode = 'normal';
    let original = '公开 编辑译文后取消', start = await snapshot();
    await editor().fill(original); await trigger('enter'); await ready(original);
    await editor().fill('Public user edited translation retained');
    await guest.locator('header').click(); await cancellation(original);
    assert.equal((await snapshot()).draft, 'Public user edited translation retained');
    assert.deepEqual((await snapshot()).sent, start.sent);
    pass('trusted-edited-native-stage-cancel-keeps-edited-translation');

    original = '公开 第二步原生发送失败';
    await editor().fill(original); await trigger('enter'); await ready(original);
    await editor().fill('Public edited draft retained on native failure');
    await sendButton().waitFor();
    await guest.evaluate(() => nativeStageFixture.removeSend());
    const failureApi = report.requests.length;
    await trigger('enter');
    await until(async () => /未找到真实发送按钮/.test(await desktop.locator('#chat-status').textContent()), 'explicit native send failure');
    assert.equal((await snapshot()).draft, 'Public edited draft retained on native failure');
    assert.deepEqual((await snapshot()).sent, start.sent);
    assert.equal(report.requests.length, failureApi);
    await guest.evaluate(() => nativeStageFixture.restoreSend());
    pass('native-send-failure-retains-edited-translation-not-old-Chinese-and-does-not-retranslate');

    original = '公开 第二步禁止汉字'; mode = 'han';
    await editor().fill(original); await trigger('enter'); await ready(original);
    const hanApi = report.requests.length;
    await trigger('enter');
    await until(async () => /汉字/.test(await desktop.locator('#chat-status').textContent()), 'second-step Han guard');
    assert.equal((await snapshot()).draft, '公开仍含汉字');
    assert.deepEqual((await snapshot()).sent, start.sent);
    await editor().fill('Public repaired English'); await trigger('enter');
    await until(async () => (await snapshot()).sent.length === start.sent.length + 1, 'trusted repair submits current text');
    assert.equal(report.requests.length, hanApi);
    pass('second-step-Han-guard-and-edited-recovery-without-extra-API');

    mode = 'fail'; original = '公开 服务失败保留原文'; start = await snapshot();
    const apiBeforeFailure = report.requests.length;
    await editor().fill(original); await trigger('enter');
    await until(async () => (await events()).some(value => value.original === original && value.stage === 'error'), 'translation service failure');
    assert.equal((await snapshot()).draft, original);
    assert.deepEqual((await snapshot()).sent, start.sent);
    assert.equal(report.requests.length, apiBeforeFailure + 1);
    await noModal();
    pass('translation-service-failure-preserves-original-with-no-auto-send-or-modal');

    original = '公开 慢翻译切换会话';
    await heldStart(original);
    await guest.evaluate(() => fixture.conversation('private', 'B'));
    await cancellation(original); mode = 'normal'; release(); await wait(150);
    assert.equal((await snapshot()).draft, original);
    assert.deepEqual((await snapshot()).sent, start.sent);
    pass('conversation-switch-invalidates-inflight-result-without-cross-conversation-write');

    original = '公开 重复长按回车与按钮';
    mode = 'hold'; await editor().fill(original); await editor().focus();
    const repeatApi = report.requests.length;
    await guest.keyboard.down('Enter');
    await until(() => report.requests.length === repeatApi + 1, 'held repeated-gesture request');
    await guest.keyboard.down('Enter'); await sendButton().click();
    assert.equal(report.requests.length, repeatApi + 1);
    assert.deepEqual((await snapshot()).sent, start.sent);
    mode = 'normal'; release(); await ready(original);
    await editor().focus(); await guest.keyboard.down('Enter'); await wait(100);
    assert.deepEqual((await snapshot()).sent, start.sent, 'held key repeat after fill is not step two');
    await guest.keyboard.up('Enter'); await trigger('enter');
    await until(async () => (await snapshot()).sent.length === start.sent.length + 1, 'new second gesture after key release');
    assert.equal(report.requests.length, repeatApi + 1);
    pass('repeated-Enter-click-during-translation-and-held-repeat-after-fill-never-send-until-new-gesture');

    original = '公开 重建输入框失效';
    await editor().fill(original); await trigger('enter'); await ready(original);
    start = await snapshot();
    await guest.evaluate(() => fixture.replaceEditor());
    await cancellation(original);
    await editor().fill('Public rebuilt editor draft');
    const rebindApi = report.requests.length;
    await trigger('enter');
    await until(async () => (await snapshot()).sent.length === start.sent.length + 1, 'rebuilt editor direct native submission');
    assert.equal((await snapshot()).sent.at(-1), 'Public rebuilt editor draft');
    assert.equal(report.requests.length, rebindApi);
    pass('editor-rebuild-invalidates-old-stage-and-new-non-Han-editor-sends-without-old-translation');

    mode = 'normal'; start = await snapshot();
    const modifiersApi = report.requests.length;
    await editor().fill('公开 Shift Enter 仅换行');
    await editor().press('Shift+Enter'); await wait(100);
    assert.equal(report.requests.length, modifiersApi);
    assert.deepEqual((await snapshot()).sent, start.sent);
    assert.match((await snapshot()).draft, /公开/);
    cdp = await app.context().newCDPSession(guest);
    await editor().fill('公开输入法'); await editor().focus();
    await cdp.send('Input.imeSetComposition', { text: '中', selectionStart: 1, selectionEnd: 1 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
    await wait(100);
    const composing = await snapshot();
    assert.ok(composing.events.some(value => value.type === 'compositionstart' && value.trusted));
    assert.ok(composing.events.some(value => value.type === 'keydown' && value.trusted && value.key === 'Enter' && (value.composing || value.keyCode === 229)), 'Native IME Enter event observed');
    assert.equal(report.requests.length, modifiersApi);
    assert.deepEqual(composing.sent, start.sent);
    await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
    await cdp.detach(); cdp = null;
    await editor().fill('');
    pass('trusted-Shift-Enter-and-native-IME-Enter-do-not-translate-or-submit');

    original = '公开 慢翻译切换账号';
    await heldStart(original);
    start = await snapshot();
    const previousGuest = guest;
    await desktop.evaluate(id => free.invoke('selectAccount', { id }), accounts[0].id);
    await cancellation(original); mode = 'normal'; release(); await wait(150);
    assert.equal(await previousGuest.evaluate(() => fixture.value()), original);
    assert.deepEqual(await previousGuest.evaluate(() => [...fixture.sent]), start.sent);
    pass('account-switch-cancels-held-native-translation-and-old-draft-is-not-overwritten');

    // Deliberate native scheduling fault, not a claim of a naturally reproduced
    // WhatsApp/Telegram delay. Only this isolated guest is wrapped, once, and
    // the original insertText always supplies the actual result or error.
    const finalAccount = accounts.at(-1);
    const finalGuest = await focusGuest(finalAccount.id, finalAccount.platform);
    assert.equal((await snapshot()).draft, original, 'Returning to the prior account retains its own original draft');
    assert.deepEqual((await snapshot()).sent, start.sent);
    pass('returning-to-previous-account-after-held-request-cancellation-retains-its-own-draft');
    await installNativeFault('nativeWriteFault', finalGuest.id, 'One delayed real insertText on the final isolated TG Z guest; no fake result.');
    original = '公开 原生回填挂起期间编辑'; mode = 'normal';
    start = await snapshot();
    await editor().fill(original); await trigger('enter');
    await until(() => app.evaluate(() => globalThis.__nativeStageFault.delayedCalls === 1), 'real stage insertText entered controlled delay');
    report.nativeWriteFault.beforeUserEdit = await snapshot();
    const editedDuringWrite = 'Public user draft typed during native write';
    await editor().focus(); await editor().press('Control+A'); await guest.keyboard.type(editedDuringWrite);
    report.nativeWriteFault.afterUserEditBeforeRelease = await snapshot();
    assert.equal(report.nativeWriteFault.afterUserEditBeforeRelease.draft, editedDuringWrite);
    await releaseNativeFault();
    await until(() => app.evaluate(() => globalThis.__nativeStageFault.settledCalls >= 1), 'real delegated insertText settled');
    await until(async () => (await events()).some(value => value.original === original && ['error', 'cancelled', 'cancel-failed'].includes(value.stage)), 'changed draft invalidates in-progress native stage');
    await wait(100);
    report.nativeWriteFault.afterRelease = await snapshot();
    await releaseNativeFault(true);
    assert.equal(report.nativeWriteFault.delayedCalls, 1);
    assert.ok(report.nativeWriteFault.delegatedCalls >= 1, 'Real insertText was called, no fake successful response');
    assert.equal(report.nativeWriteFault.afterRelease.draft, editedDuringWrite, 'Late stage write must preserve the user\'s newer visible draft');
    assert.deepEqual(report.nativeWriteFault.afterRelease.sent, start.sent);
    pass('controlled-once-delayed-real-insertText-cannot-overwrite-user-edit-during-stage');

    // Reuse exactly the same native scheduling fault, now changing only the
    // conversation identity while preserving the real native editor node.
    await installNativeFault('nativeContextFault', finalGuest.id, 'One delayed real insertText across a same-editor conversation switch on the isolated TG Z guest; no fake result.');
    original = '公开 原生回填挂起切换会话';
    start = await snapshot();
    const oldContext = await desktop.evaluate(() => currentView.chatStatus.conversationKey);
    const sameEditor = await editor().elementHandle();
    await editor().fill(original); await trigger('enter');
    await until(() => app.evaluate(() => globalThis.__nativeStageFault.delayedCalls === 1), 'same-editor stage entered controlled native delay');
    report.nativeContextFault.beforeContextChange = await snapshot();
    report.nativeContextFault.oldConversationKey = oldContext;
    await guest.evaluate(() => fixture.conversation('private', 'A'));
    const newContext = await until(async () => {
      const status = await desktop.evaluate(() => currentView.chatStatus);
      return status?.conversationKey && status.conversationKey !== oldContext ? status.conversationKey : false;
    }, 'different identified conversation on the same editor');
    report.nativeContextFault.newConversationKey = newContext;
    report.nativeContextFault.sameEditorNode = await sameEditor.evaluate(node => node.isConnected && node === document.querySelector('#editable-message-text'));
    await sameEditor.dispose();
    assert.equal(report.nativeContextFault.sameEditorNode, true, 'The context transition must retain the actual editor node');
    const newConversationDraft = 'Public new conversation draft retained';
    await editor().focus(); await editor().press('Control+A'); await guest.keyboard.type(newConversationDraft);
    report.nativeContextFault.beforeRelease = await snapshot();
    assert.equal(report.nativeContextFault.beforeRelease.draft, newConversationDraft);
    await releaseNativeFault();
    await until(() => app.evaluate(() => globalThis.__nativeStageFault.settledCalls >= 1), 'same-editor delegated insertText settled');
    await cancellation(original);
    await wait(100);
    report.nativeContextFault.afterRelease = await snapshot();
    await releaseNativeFault(true);
    assert.equal(report.nativeContextFault.delayedCalls, 1);
    assert.ok(report.nativeContextFault.delegatedCalls >= 1, 'Original insertText must execute in the controlled context-switch test');
    assert.equal(report.nativeContextFault.afterRelease.draft, newConversationDraft, 'An old conversation\'s late write must not change the new conversation draft');
    assert.deepEqual(report.nativeContextFault.afterRelease.sent, start.sent);
    assert.equal(await desktop.evaluate(() => currentView.chatStatus.conversationKey), newContext);
    assert.equal((await events()).some(value => value.original === original && value.stage === 'ready'), false, 'Old context may not publish a successful prepared stage');
    pass('controlled-once-delayed-real-insertText-cannot-pollute-a-new-conversation-on-the-same-editor');

    await noModal();
    assert.deepEqual(report.blocked, []);
    assert.deepEqual(report.pageErrors, []);
    assert.deepEqual(identities(), prepared.sourceBefore, 'Production sources changed during native send acceptance');
    report.passed = true;
  } catch (error) {
    report.error = error.stack;
    process.exitCode = 1;
  } finally {
    release();
    try { if (cdp) await cdp.detach(); }
    catch (error) { report.cleanup.detachError = error.stack; report.passed = false; process.exitCode = 1; }
    try { await releaseNativeFault(true); }
    catch (error) { report.cleanup.nativeFaultError = error.stack; report.passed = false; process.exitCode = 1; }
    try {
      if (app) {
        let metricError;
        try { report.cleanup.observedProcesses = await app.evaluate(({ app }) => app.getAppMetrics().map(value => ({ pid: value.pid, type: value.type }))); }
        catch (error) { metricError = error; report.cleanup.metricError = error.stack; }
        await app.close();
        report.cleanup.appCloseReturned = true;
        await until(() => child.exitCode !== null || child.signalCode !== null, 'owned application exit', 10000);
        assert.equal(child.exitCode, 0, 'Owned launcher must exit normally');
        report.cleanup.exitCode = child.exitCode;
        report.cleanup.signalCode = child.signalCode;
        const observedPids = [...new Set([child.pid, report.process?.pid, ...(report.process?.metrics || []).map(value => value.pid), ...(report.cleanup.observedProcesses || []).map(value => value.pid)].filter(value => value !== undefined))];
        await until(() => observedPids.every(pid => !processExists(pid)), 'actual main, launcher and observed app processes exit', 10000);
        report.cleanup.observedPids = observedPids;
        report.cleanup.pidExited = !processExists(child.pid);
        report.cleanup.actualMainPidExited = !!report.process?.pid && !processExists(report.process.pid);
        assert.equal(report.cleanup.pidExited, true);
        assert.equal(report.cleanup.actualMainPidExited, true, 'Actual Electron main must exit, not only its shell launcher');
        if (report.exitEvidenceInstalled) {
          report.cleanup.actualMainExit = JSON.parse(fs.readFileSync(exitEvidenceFile, 'utf8'));
          assert.equal(report.cleanup.actualMainExit.pid, report.process.pid);
          assert.equal(path.resolve(report.cleanup.actualMainExit.profile), profile);
          assert.ok(report.cleanup.actualMainExit.events.some(value => value.event === 'will-quit'), 'Actual main normal quit lifecycle must be observed');
          for (const value of report.cleanup.actualMainExit.events) if (value.event === 'exit') assert.equal(value.code, 0, 'Actual main exit code must be zero when observed');
        }
        assert.equal(report.exitEvidenceInstalled, true, 'Normal actual-main exit requires a verified ownership and lifecycle observer');
        if (metricError) throw metricError;
        report.cleanup.closedNormally = true;
      }
    } catch (error) { report.passed = false; report.cleanup.error = error.stack; process.exitCode = 1; }
    finally {
      if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
      report.sourceAfter = identities();
      if (JSON.stringify(report.sourceAfter) !== JSON.stringify(prepared.sourceBefore)) { report.passed = false; report.sourceChanged = true; process.exitCode = 1; }
      fs.writeFileSync(path.join(directory, 'results.json'), JSON.stringify(report, null, 2) + '\n');
      console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, directory, error: report.error, cleanup: report.cleanup }, null, 2));
    }
  }
})();
