'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
let playwright;
try { playwright = require('playwright'); }
catch { playwright = require(process.env.FREE_PLAYWRIGHT_PATH || 'C:\\Users\\Administrator\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\node\\node_modules\\playwright'); }

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'output', 'guest-incremental-scan');
fs.mkdirSync(output, { recursive: true });
const runDirectory = fs.mkdtempSync(path.join(output, 'electron-'));
const profile = path.join(runDirectory, 'profile'), runtime = path.join(runDirectory, 'runtime');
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
const appDirectory = path.join(runtime, 'resources', 'app');
fs.mkdirSync(appDirectory, { recursive: true });
fs.writeFileSync(path.join(appDirectory, 'package.json'), JSON.stringify({ name: 'guest-incremental-scan-fixture', version: '1.0.0', main: 'index.cjs' }));

// Work counters belong only to the isolated derived preload. They forward the
// real production functions and never suppress the normal three-second audit.
const prefix = `
'use strict';
let incrementalProbe, incrementalTrace = null, incrementalFullCause = null, incrementalInFallback = false, incrementalSettleDepth = 0;
const incrementalFresh = () => ({ scans: [], totals: { bodyRows: 0, textReads: 0, documentQueries: 0, subtreeQueries: 0, discoveredElements: 0, settleCalls: 0, settleFullRequests: 0 } });
incrementalProbe = incrementalFresh();
function incrementalCount(key, amount = 1) { incrementalProbe.totals[key] += amount; if (incrementalTrace) incrementalTrace[key] = (incrementalTrace[key] || 0) + amount; }
const incrementalNativeInterval = globalThis.setInterval;
globalThis.setInterval = (callback, milliseconds, ...args) => incrementalNativeInterval(milliseconds === 3000 && callback === scheduleScan ? function(...values) {
  incrementalInFallback = true; try { return Reflect.apply(callback, this, values); } finally { incrementalInFallback = false; }
} : callback, milliseconds, ...args);
`;
const probe = `
const incrementalOriginalRendered = renderedMessages, incrementalOriginalBody = whatsappMessageContent, incrementalOriginalScan = scan;
const incrementalOriginalSchedule = scheduleScan, incrementalOriginalSettle = settleIncomingRequest;
renderedMessages = function(root = document) {
  incrementalCount(root === document ? 'documentQueries' : 'subtreeQueries');
  const result = incrementalOriginalRendered(root); incrementalCount('discoveredElements', result.length); return result;
};
whatsappMessageContent = function(element) { incrementalCount('bodyRows'); return incrementalOriginalBody(element); };
scheduleScan = function(...args) {
  if (incrementalSettleDepth) incrementalCount('settleFullRequests');
  if (!incrementalInFallback || incrementalFullCause === null) incrementalFullCause = incrementalInFallback ? 'fallback' : 'explicit';
  return incrementalOriginalSchedule(...args);
};
settleIncomingRequest = function(...args) {
  incrementalCount('settleCalls'); incrementalSettleDepth++;
  try { return incrementalOriginalSettle(...args); } finally { incrementalSettleDepth--; }
};
scan = function(...args) {
  const row = { fullCause: incrementalFullCause, bodyRows: 0, textReads: 0, documentQueries: 0, subtreeQueries: 0, discoveredElements: 0 };
  incrementalFullCause = null; incrementalTrace = row;
  try { return incrementalOriginalScan(...args); }
  finally { incrementalTrace = null; row.retainedRecords = messages.size; incrementalProbe.scans.push(row); }
};
fixtureIpc.on('fixture:incremental-probe', (_event, value) => {
  if (value.reset) incrementalProbe = incrementalFresh();
  if (value.full) scheduleScan();
  const subjects = [...messages.values()].filter(record => record.bodyRow?.getAttribute('data-id') === value.subjectId || record.element?.closest('[data-id], [data-mid], [data-message-id]')?.getAttribute('data-id') === value.subjectId).map(record => ({ state: record.state, connected: record.element?.isConnected === true, nodeConnected: record.node?.isConnected === true }));
  fixtureIpc.send('fixture:incremental-probe-result', { requestId: value.requestId, ...incrementalProbe, pendingScan: !!scanTimer, activeTranslations, retainedRecords: messages.size, subjects });
});
`;
fs.writeFileSync(path.join(appDirectory, 'index.cjs'), `
// The native starred reader enforces the WhatsApp origin. Preserve that check
// by serving this authored fixture at its exact origin, never by disabling it.
const electron=require('electron'),originalLoadFile=electron.BrowserWindow.prototype.loadFile;
electron.BrowserWindow.prototype.loadFile=function(file,options){
  return require('node:path').basename(file)==='wa-current.html'
    ?this.loadURL('https://web.whatsapp.com/?platform=whatsapp-modern')
    :Reflect.apply(originalLoadFile,this,[file,options]);
};
electron.app.whenReady().then(()=>{
  const protocol=electron.session.defaultSession.protocol,original=protocol.handle.bind(protocol);
  protocol.handle=(scheme,handler)=>original(scheme,request=>new URL(request.url).origin==='https://web.whatsapp.com'
    ?new Response(require('node:fs').readFileSync(${JSON.stringify(path.join(root,'tests/fixtures/wa-current.html'))},'utf8'),{headers:{'content-type':'text/html'}})
    :handler(request));
});
require(${JSON.stringify(path.join(root, 'tests', 'fixtures', 'chat-main.cjs'))});
const fs = require('node:fs'), path = require('node:path');
const file = path.join(process.env.FREE_CHAT_TEST_PROFILE, 'controlled-chat-preload.cjs');
let source = fs.readFileSync(file, 'utf8');
const seam = 'const messageText = element => {';
if (source.split(seam).length !== 2) throw new Error('Message text counter seam changed');
source = source.replace(seam, seam + "incrementalCount('textReads');");
fs.writeFileSync(file, ${JSON.stringify(prefix)} + source + ${JSON.stringify(probe)});
require('electron').ipcMain.on('fixture:incremental-probe-result', (event, payload) => global.chatFixture.events.push({ guest: event.sender.id, channel: 'incremental-probe-result', payload }));
`);

const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const productionFile = path.join(root, 'src', 'chat-preload.cjs');
const report = {
  passed: false, profile, productionPreloadSha256: hash(productionFile), checks: [], platforms: {}, errors: [],
  measurement: 'Counts production body/text reads and full-document/subtree message enumeration separately for each scan. Counts are not CPU or latency measurements. The unchanged periodic full audit is explicitly identified, not disabled or counted as incremental work.',
  limitations: ['Authored Electron DOM/native metadata and in-process mock translation only; no real account, API or platform delivery.', 'Targeted fixture checks do not replace the sustained multi-account performance comparison.']
};
let app, id, page, sequence = 0;
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
async function until(callback, timeout = 10000) {
  const deadline = Date.now() + timeout; let last;
  while (Date.now() < deadline) {
    try { const result = await callback(); if (result) return result; } catch (error) { last = error; }
    await wait(25);
  }
  throw last || new Error('Incremental fixture condition timed out');
}
const events = channel => app.evaluate((_electron, input) => global.chatFixture.events.filter(value => value.guest === input.id && value.channel === input.channel).map(value => value.payload), { id, channel });
const translations = () => app.evaluate((_electron, guest) => global.chatFixture.translations.filter(value => value.guest === guest), id);
async function inspect(options = {}) {
  const requestId = ++sequence;
  await app.evaluate(({ webContents }, input) => webContents.fromId(input.id).send('fixture:incremental-probe', input.value), { id, value: { requestId, ...options } });
  return until(async () => (await events('incremental-probe-result')).find(value => value.requestId === requestId));
}
async function idle() {
  await until(async () => { const value = await inspect(); return !value.pendingScan && value.activeTranslations === 0; });
  await wait(90);
  await until(async () => { const value = await inspect(); return !value.pendingScan && value.activeTranslations === 0; });
}
async function resetWork() { await idle(); await inspect({ reset: true }); }
function acceptIncremental(stats, label, wa, expectedBodies = 1) {
  const fallback = stats.scans.filter(scan => scan.documentQueries && scan.fullCause === 'fallback');
  const unexpectedFull = stats.scans.filter(scan => scan.documentQueries && scan.fullCause !== 'fallback');
  assert.equal(unexpectedFull.length, 0, label + ': a normal change requested full-document enumeration');
  const incremental = stats.scans.filter(scan => !scan.documentQueries);
  assert.ok(incremental.length, label + ': no actual incremental scan occurred');
  assert.ok(incremental.some(scan => (wa ? scan.bodyRows : scan.textReads) > 0), label + ': changed body was never read');
  for (const scan of incremental) {
    assert.ok(scan.bodyRows <= expectedBodies * 4, label + ': unchanged WA history was reparsed');
    assert.ok(scan.textReads <= expectedBodies * 12, label + ': unchanged history text was reread');
    assert.ok(scan.discoveredElements <= expectedBodies * 4, label + ': subtree enumeration included unrelated history');
  }
  assert.equal(stats.totals.settleFullRequests, 0, label + ': translation settlement requested a full scan');
  return { ...stats, fallbackScans: fallback.length, incrementalScans: incremental.length };
}
async function translatedOnce(text, rowSelector) {
  await until(async () => (await translations()).some(value => value.text === text));
  await until(async () => (await page.locator(rowSelector + ' .hg-translate-res').allTextContents()).includes('译文：' + text));
  await idle();
  assert.equal((await translations()).filter(value => value.text === text).length, 1, 'Fixture service was called more than once for the same body');
  assert.equal(await page.locator(rowSelector + ' .hg-translate-res').count(), 1, 'Duplicate translation region');
}
async function rejectStaleDraft(change, expectedPeer) {
  const editor = page.locator('[contenteditable]').first(), text = '中文公开草稿 ' + (++sequence);
  const before = (await events('prepare-send')).length;
  await editor.fill(text); await editor.press('Enter');
  const draft = await until(async () => (await events('prepare-send')).slice(before).at(-1));
  const previous = (await events('draft-invalidated')).length;
  await change();
  await until(async () => (await events('draft-invalidated')).length > previous);
  if (expectedPeer) await until(async () => (await events('context')).at(-1)?.conversationId === expectedPeer);
  assert.equal(await editor.innerText(), text);
  assert.deepEqual(await page.evaluate(() => fixture.sent), []);
  const commandId = 'incremental-stale-' + (++sequence);
  await app.evaluate((_electron, input) => global.chatFixture.command(input.id, input.command), { id, command: { commandId, action: 'send', draftId: draft.draftId, pageToken: draft.pageToken, conversationKey: draft.conversationKey, text: 'Public stale draft must never send' } });
  const result = await until(async () => (await events('command-result')).find(value => value.commandId === commandId));
  assert.equal(result.ok, false);
  assert.deepEqual(await page.evaluate(() => fixture.sent), []);
  await editor.fill('');
}

async function checkPlatform(platform) {
  const wa = platform.startsWith('whatsapp');
  const fixturePlatform = wa ? 'whatsapp-modern' : platform;
  const previousWindows = new Set(app.windows());
  id = await app.evaluate((_electron, platform) => global.chatFixture.open(platform), fixturePlatform);
  page = await until(() => app.windows().find(value => !previousWindows.has(value) && value.url().includes('platform=' + fixturePlatform)));
  page.on('pageerror', error => report.errors.push(platform + ': ' + error.message));
  await page.waitForFunction(() => !!window.fixture); await until(async () => (await events('ready')).length);
  await page.evaluate(wa => {
    if (wa) fixture.clear(); else document.querySelector('#messages').replaceChildren();
    const old = Math.floor(new Date().setHours(0, 0, 0, 0) / 1000) - 1;
    for (let index = 0; index < 240; index++) fixture.append('Public previous history ' + index, { id: wa ? 'history-' + index : 1000 + index, timestamp: old, old: true });
  }, wa);
  const config = { platform, translation: { incoming: true, outgoing: true, from: 'auto', to: 'zh', outgoingTo: 'en', group: false, prohibitChinese: true }, settings: { historyTranslation: false, confirmSend: true, doubleInput: false }, serviceReady: true };
  await app.evaluate((_electron, input) => global.chatFixture.config(input.id, input.config), { id, config });
  await until(async () => (await events('status')).some(value => value.supported && value.canCompose));
  await idle(); assert.equal((await translations()).length, 0, 'Historical messages unexpectedly reached the service');
  await inspect({ reset: true, full: true });
  await until(async () => (await inspect()).scans.some(scan => scan.documentQueries)); await idle();
  const initial = await inspect();
  assert.ok(initial.scans.some(scan => scan.documentQueries && scan.textReads >= 240), 'Reference full scan did not actually read 240 historical bodies');
  const measurements = report.platforms[platform] = { initialFull: initial, phases: {} };
  const attribute = wa ? 'data-id' : platform === 'telegram-k' ? 'data-mid' : 'data-message-id';
  const rowId = wa ? 'incremental-public' : '2000', selector = '[' + attribute + '="' + rowId + '"]';

  if(wa){
    assert.equal(new URL(page.url()).origin,'https://web.whatsapp.com');
    await page.evaluate(()=>fixture.append('Public stable starred row',{id:'incremental-stable-star',star:true}));
    await translatedOnce('Public stable starred row','[data-id="incremental-stable-star"]');
  }

  await resetWork();
  const original = 'Public incremental body ' + platform;
  await page.evaluate(({ id, text }) => fixture.append(text, { id }), { id: rowId, text: original });
  await translatedOnce(original, selector);
  const added = await inspect();
  assert.ok(added.totals.settleCalls > 0, 'Actual translation settlement was not observed');
  measurements.phases.newWrapperAndSettlement = acceptIncremental(added, platform + ' new wrapper and settlement', wa);
  report.checks.push(platform + ': new row wrapper plus translated settlement reads the changed body, not 240 historical bodies');

  await resetWork();
  const edited = 'Public edited body ' + platform;
  await page.evaluate(({ selector, text, wa, platform }) => {
    document.querySelector(selector).querySelector(wa ? '[data-testid="selectable-text"]' : platform === 'telegram-k' ? '.message' : '.text-content').textContent = text;
  }, { selector, text: edited, wa, platform });
  await translatedOnce(edited, selector);
  measurements.phases.bodyEdit = acceptIncremental(await inspect(), platform + ' edit', wa);

  if (wa) {
    await resetWork();
    const caption = '图片中文附言第一段\n中文附言第二段';
    await page.evaluate(selector => {
      const row = document.querySelector(selector), first = row.querySelector('[data-testid="selectable-text"]');
      const image = document.createElement('img'); image.alt = 'Public fixture image'; image.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
      row.prepend(image); first.textContent = '图片中文附言第一段';
      const second = document.createElement('span'); second.setAttribute('data-testid', 'selectable-text'); second.textContent = '中文附言第二段'; row.append(second);
    }, selector);
    await translatedOnce(caption, selector);
    measurements.phases.fragmentedChineseCaption = acceptIncremental(await inspect(), platform + ' Chinese fragmented caption', true, 2);
    await resetWork();
    const changed = '图片中文附言第一段已修改\n中文附言第二段';
    await page.evaluate(selector => { document.querySelector(selector).querySelector('[data-testid="selectable-text"]').firstChild.data = '图片中文附言第一段已修改'; }, selector);
    await translatedOnce(changed, selector);
    measurements.phases.captionCharacterEdit = acceptIncremental(await inspect(), platform + ' caption character edit', true, 2);
    report.checks.push(platform + ': Chinese image caption fragments and character edits translate the complete caption once');

    // A drawer row lies outside #main, so only the native starred discovery
    // path can translate it. Its edit must not reparse the current history.
    const drawerSelector='[data-id="incremental-drawer-star"]';
    await page.evaluate(()=>{
      fixture.append('Public outside-main starred row',{id:'incremental-drawer-star',star:true,remoteUser:'90003'});
      const drawer=document.createElement('aside');document.body.append(drawer);
      drawer.append(document.querySelector('[data-id="incremental-drawer-star"]').parentElement);
    });
    await translatedOnce('Public outside-main starred row',drawerSelector);await resetWork();
    await page.evaluate(selector=>{document.querySelector(selector).querySelector('[data-testid="selectable-text"]').textContent='Public edited outside-main starred row';},drawerSelector);
    await translatedOnce('Public edited outside-main starred row',drawerSelector);
    measurements.phases.starredDrawerEdit=acceptIncremental(await inspect(),platform+' starred drawer edit',true);
    report.checks.push(platform+': existing star does not force full-history scans; outside-main starred edits retain subtree discovery');
    await page.evaluate(selector=>document.querySelector(selector).parentElement.parentElement.remove(),drawerSelector);await idle();

    await resetWork(); await app.evaluate(() => global.chatFixture.delay(700));
    const heldId = 'incremental-inflight', heldText = 'Public held remount ' + platform, heldSelector = '[data-id="' + heldId + '"]';
    await page.evaluate(({ id, text }) => fixture.append(text, { id }), { id: heldId, text: heldText });
    await until(async () => (await translations()).some(value => value.text === heldText));
    await page.evaluate(selector => document.querySelector(selector).parentElement.remove(), heldSelector);
    await until(async () => (await inspect({ subjectId: heldId })).subjects.some(value => !value.connected));
    await page.evaluate(({ id, text }) => fixture.append(text, { id, existingModel: true, direction: false }), { id: heldId, text: heldText });
    await translatedOnce(heldText, heldSelector); await app.evaluate(() => global.chatFixture.delay(0));
    const rebound = await inspect({ subjectId: heldId });
    assert.equal(rebound.subjects.length, 1); assert.equal(rebound.subjects[0].connected, true);
    measurements.phases.inflightDeleteRemount = acceptIncremental(rebound, platform + ' delete pending row then same-ID remount', true);
    report.checks.push(platform + ': removing a pending row then remounting the same native ID retains exactly one request and one result');

    await rejectStaleDraft(() => page.evaluate(() => { document.querySelector('#pane-side').hidden = true; }));
    await page.evaluate(() => { document.querySelector('#pane-side').hidden = false; });
    await until(async () => (await events('context')).at(-1)?.conversationId === '90001@lid');
    report.checks.push(platform + ': hiding the selected-row ancestor preserves draft and rejects stale send');
    await rejectStaleDraft(() => page.evaluate(() => { fixture.clear(); fixture.identity('90002', 'lid'); document.querySelector('#main > header').textContent = 'Other public conversation'; }), '90002@lid');
  } else {
    await rejectStaleDraft(() => page.evaluate(() => fixture.conversation('private', 'B')), '1002');
  }
  report.checks.push(platform + ': switching native conversation invalidates the old draft and prevents sending to the wrong peer');
  assert.deepEqual(await page.evaluate(() => fixture.sent), []);
}

async function run() {
  const env = { ...process.env, FREE_CHAT_TEST_PROFILE: profile }; delete env.ELECTRON_RUN_AS_NODE;
  app = await playwright._electron.launch({ executablePath: path.join(runtime, 'electron.exe'), cwd: root, env, timeout: 25000 });
  await app.firstWindow();
  for (const platform of ['whatsapp', 'whatsapp-pure', 'telegram-k', 'telegram-z']) await checkPlatform(platform);
  assert.deepEqual(report.errors, []);
  assert.equal(hash(productionFile), report.productionPreloadSha256, 'Production source changed during the run');
  report.passed = true;
}
run().catch(error => { report.error = error.stack; process.exitCode = 1; }).finally(async () => {
  if (app) await app.close();
  fs.writeFileSync(path.join(runDirectory, 'results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ passed: report.passed, report: path.join(runDirectory, 'results.json'), checks: report.checks, error: report.error }, null, 2));
});
