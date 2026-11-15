'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), { createHash } = require('node:crypto');
let playwright;
try { playwright = require('playwright'); }
catch { playwright = require(process.env.FREE_PLAYWRIGHT_PATH || 'C:\\Users\\Administrator\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\node\\node_modules\\playwright'); }
const root = path.resolve(__dirname, '..'), output = path.join(root, 'output', 'guest-scan-optimization');
fs.mkdirSync(output, { recursive: true });
const runDirectory = fs.mkdtempSync(path.join(output, 'electron-')), profile = path.join(runDirectory, 'profile'), runtime = path.join(runDirectory, 'runtime');
fs.mkdirSync(profile);
function linkRuntime(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (from === path.join(root, 'runtime', 'resources') && entry.name === 'app') continue;
    const source = path.join(from, entry.name), destination = path.join(to, entry.name);
    if (entry.isDirectory()) linkRuntime(source, destination); else fs.linkSync(source, destination);
  }
}
linkRuntime(path.join(root, 'runtime'), runtime);
const appDirectory = path.join(runtime, 'resources', 'app'); fs.mkdirSync(appDirectory, { recursive: true });
fs.writeFileSync(path.join(appDirectory, 'package.json'), JSON.stringify({ name: 'guest-scan-performance-fixture', version: '1.0.0', main: 'index.cjs' }));
// Instrument only the isolated derived preload. The production scanner, native
// identities, draft checks and translation requests run unchanged underneath.
// Legacy mode recreates the prior target-only mutation filter for paired counts.
const probe = `
let fixtureScanCount = 0, fixtureLegacyFilter = false;
const fixtureOriginalScan = scan, fixtureOriginalMutationFilter = mutationNeedsScan;
scan = function(...args) { fixtureScanCount++; return fixtureOriginalScan(...args); };
mutationNeedsScan = record => fixtureLegacyFilter
  ? !(record.target.nodeType === 1 && record.target.closest('[data-free-translation], [data-free-draft-controls]') || record.target.parentElement?.closest('[data-free-translation], [data-free-draft-controls]'))
  : fixtureOriginalMutationFilter(record);
fixtureIpc.on('fixture:scan-probe', (_event, value) => {
  if (typeof value.legacy === 'boolean') fixtureLegacyFilter = value.legacy;
  if (value.reset) fixtureScanCount = 0;
  fixtureIpc.send('fixture:scan-probe-result', { requestId: value.requestId, scans: fixtureScanCount });
});
`;
fs.writeFileSync(path.join(appDirectory, 'index.cjs'), `
require(${JSON.stringify(path.join(root, 'tests', 'fixtures', 'chat-main.cjs'))});
require('node:fs').appendFileSync(require('node:path').join(process.env.FREE_CHAT_TEST_PROFILE, 'controlled-chat-preload.cjs'), ${JSON.stringify(probe)});
require('electron').ipcMain.on('fixture:scan-probe-result', (event, payload) => global.chatFixture.events.push({ guest: event.sender.id, channel: 'scan-probe-result', payload }));
`);
const report = { passed: false, profile, productionPreloadSha256: createHash('sha256').update(fs.readFileSync(path.join(root, 'src', 'chat-preload.cjs'))).digest('hex'), checks: [], counts: {}, errors: [], limitation: 'Authored Electron DOM/native fixtures and mock translation; no real account, network API, login or real-platform performance acceptance' };
let app, id, page, requestSequence = 0;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(callback, timeout = 8000) {
  const deadline = Date.now() + timeout; let last;
  while (Date.now() < deadline) { try { const result = await callback(); if (result) return result; } catch (error) { last = error; } await wait(30); }
  throw last || new Error('Guest scan fixture timeout');
}
const events = channel => app.evaluate((_electron, args) => global.chatFixture.events.filter(value => value.guest === args.id && value.channel === args.channel).map(value => value.payload), { id, channel });
const translated = () => app.evaluate((_electron, id) => global.chatFixture.translations.filter(value => value.guest === id), id);
async function probeScan(options = {}) {
  const requestId = ++requestSequence;
  await app.evaluate(({ webContents }, input) => webContents.fromId(input.id).send('fixture:scan-probe', input.value), { id, value: { requestId, ...options } });
  return until(async () => (await events('scan-probe-result')).find(value => value.requestId === requestId));
}
async function pairedCount(action) {
  const counts = {};
  for (const legacy of [true, false]) {
    await probeScan({ legacy, reset: true }); await action(); await wait(180);
    counts[legacy ? 'legacy' : 'optimized'] = (await probeScan()).scans;
  }
  assert.ok(counts.legacy >= 4, 'Legacy observer must reproduce repeated full scans');
  assert.ok(counts.optimized <= 1, 'Optimized observer permits at most one unrelated 3-second fallback');
  return counts;
}
async function run() {
  const env = { ...process.env, FREE_CHAT_TEST_PROFILE: profile }; delete env.ELECTRON_RUN_AS_NODE;
  app = await playwright._electron.launch({ executablePath: path.join(runtime, 'electron.exe'), cwd: root, env, timeout: 25000 });
  await app.firstWindow();
  id = await app.evaluate(() => global.chatFixture.open('whatsapp-modern'));
  page = await until(() => app.windows().find(value => value.url().includes('platform=whatsapp-modern')));
  page.on('pageerror', error => report.errors.push(error.message));
  await page.waitForFunction(() => !!window.fixture); await until(async () => (await events('ready')).length);
  const config = { platform: 'whatsapp', translation: { incoming: true, outgoing: true, from: 'auto', to: 'zh', outgoingTo: 'en', group: false, prohibitChinese: true }, settings: { historyTranslation: false, confirmSend: true, doubleInput: false }, serviceReady: true };
  await app.evaluate((_electron, input) => global.chatFixture.config(input.id, input.config), { id, config });
  await until(async () => (await events('status')).some(value => value.supported && value.canCompose));
  await page.evaluate(() => {
    const row = document.createElement('div'); row.id = 'busy-background-group'; row.setAttribute('role', 'row'); row.setAttribute('aria-selected', 'false');
    const preview = document.createElement('span'); preview.textContent = 'Public group preview'; row.append(preview); document.querySelector('#pane-side').append(row);
  });
  await wait(250);
  report.counts.sidebar = await pairedCount(async () => {
    for (let index = 0; index < 8; index++) { await page.evaluate(index => { document.querySelector('#busy-background-group span').textContent = 'Public group batch ' + index; }, index); await wait(90); }
  });
  report.checks.push('Non-selected WA sidebar previews no longer cause repeated message scans');
  report.counts.translationUi = await pairedCount(async () => {
    for (let index = 0; index < 8; index++) {
      await page.evaluate(() => { const node = document.createElement('div'); node.setAttribute('data-free-translation', ''); node.textContent = 'Local translation display'; document.querySelector('#messages').append(node); node.remove(); }); await wait(90);
    }
  });
  report.checks.push('Authored translation insertion/removal does not schedule itself');
  await probeScan({ legacy: false, reset: true });
  await page.evaluate(() => fixture.append('Public fresh incoming body', { id: 'incremental-fixture' }));
  await until(async () => (await translated()).some(value => value.text === 'Public fresh incoming body'));
  const row = page.locator('[data-id="incremental-fixture"]'); await row.locator('.hg-translate-res').waitFor();
  await page.evaluate(() => { document.querySelector('[data-id="incremental-fixture"] [data-testid="selectable-text"]').textContent = 'Public edited body'; });
  await until(async () => (await translated()).some(value => value.text === 'Public edited body'));
  await page.evaluate(() => {
    const node = document.createElement('span'); node.dataset.testid = 'selectable-text'; node.textContent = 'Public caption';
    document.querySelector('[data-id="incremental-fixture"]').append(node);
  });
  await until(async () => (await translated()).some(value => value.text === 'Public edited body\nPublic caption'));
  report.checks.push('New messages, text edits and whole-row appended captions reach the production translator');
  await page.evaluate(() => fixture.remount('incremental-fixture', 'Public edited body'));
  await row.locator('.hg-translate-res').waitFor();
  const beforeDelete = (await probeScan({ reset: true })).scans;
  await page.evaluate(() => document.querySelector('[data-id="incremental-fixture"]').parentElement.remove());
  await until(async () => (await probeScan()).scans > beforeDelete);
  report.checks.push('Virtual remount and native row removal remain observable');
  const editor = page.locator('[contenteditable]');
  await editor.fill('中文 pending draft'); await editor.press('Enter');
  const draft = await until(async () => (await events('prepare-send')).at(-1));
  assert.equal(draft.text, '中文 pending draft');
  const beforeInvalidation = (await events('draft-invalidated')).length;
  await page.evaluate(() => { document.querySelector('#pane-side').hidden = true; });
  await until(async () => (await events('draft-invalidated')).length > beforeInvalidation);
  assert.equal(await editor.innerText(), '中文 pending draft'); assert.deepEqual(await page.evaluate(() => fixture.sent), []);
  const commandId = 'stale-scan-fixture';
  await app.evaluate((_electron, input) => global.chatFixture.command(input.id, input.command), { id, command: { commandId, action: 'send', draftId: draft.draftId, pageToken: draft.pageToken, conversationKey: draft.conversationKey, text: 'Must never be sent' } });
  const result = await until(async () => (await events('command-result')).find(value => value.commandId === commandId));
  assert.equal(result.ok, false); assert.deepEqual(await page.evaluate(() => fixture.sent), []);
  await page.evaluate(() => { document.querySelector('#pane-side').hidden = false; });
  await until(async () => (await events('context')).at(-1).conversationId === '90001@lid');
  report.checks.push('Hiding the selected-row ancestor invalidates pending draft promptly, preserves the original and rejects stale send');
  await page.screenshot({ path: path.join(runDirectory, 'final.png') });
  assert.deepEqual(report.errors, []); report.passed = true;
}
run().catch(error => { report.error = error.stack; process.exitCode = 1; }).finally(async () => {
  if (app) await app.close();
  fs.writeFileSync(path.join(runDirectory, 'results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ passed: report.passed, report: path.join(runDirectory, 'results.json'), counts: report.counts, checks: report.checks, error: report.error }, null, 2));
});
