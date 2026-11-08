'use strict';
// Actual Electron IPC / native-view / renderer flow, with a strictly isolated
// exact-origin route implementing only the cited public native module contract.
// No login, original Free process, real message, provider API or OS toast/sound.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), crypto = require('node:crypto');
let pw; try { pw = require('playwright'); } catch { pw = require(process.env.FREE_PLAYWRIGHT_PATH || 'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'); }
const root = path.resolve(__dirname, '..'), base = path.join(root, 'output/whatsapp-activity'); fs.mkdirSync(base, { recursive: true });
const output = fs.mkdtempSync(path.join(base, 'run-')), profile = path.join(output, 'profile'), checks = [], errors = [];
const sourceFiles = fs.readdirSync(path.join(root, 'src'), { recursive: true }).filter(file => fs.statSync(path.join(root, 'src', file)).isFile()).map(file => 'src/' + file.replaceAll('\\', '/')).sort();
const hashes = () => Object.fromEntries(sourceFiles.map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')]));
const sourceBefore = hashes();
let app, page, passed = false, error = '', fastUnreadLatencyMs = null;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, duration = 15000) { let last; for (let start = Date.now(); Date.now() - start < duration;) { try { const value = await fn(); if (value) return value; } catch (e) { last = e; } await wait(40); } throw last || Error('activity wait timeout'); }
const state = () => page.evaluate(() => free.invoke('getState'));
const tab = id => page.locator(`[data-select-account="${id}"]`);
const soundCount = () => page.evaluate(() => window.activityNotices.length);
const noticeCount = () => app.evaluate(() => globalThis.activityOSNotices.length);
function pass(name) { checks.push(name); console.log('PASS ' + name); }
const fixture = String.raw`<!doctype html><meta charset="utf-8"><title>Public native activity contract fixture</title>
<body><div id="pane-side"><h1>公开原生事件合同测试，没有打开任何聊天</h1></div>
<script>
class Events {
  constructor(){this.handlers=new Map();}
  on(name,fn){const list=this.handlers.get(name)||[];list.push(fn);this.handlers.set(name,list);}
  off(name,fn){this.handlers.set(name,(this.handlers.get(name)||[]).filter(value=>value!==fn));}
  emit(name,...args){for(const fn of [...(this.handlers.get(name)||[])])fn(...args);}
}
const Msg=new Events(),Socket=new Events(),Chat=new Events();
const peer={_serialized:'10001@c.us'},chat={archive:false,mute:{expiration:0},__x_unreadCount:3};
let unread=3;
Object.defineProperty(chat,'__x_unreadCount',{get(){window.fixtureUnreadReadAt=performance.timeOrigin+performance.now();return unread;}});
Chat.get=remote=>(typeof remote==='string'?remote:remote._serialized||remote.$1)==='10001@c.us'?chat:null;
Socket.state='CONNECTED';Socket.hasSynced=true;
function model(key,extra={}){
 const message={id:{_serialized:key,fromMe:extra.fromMe===true,remote:peer},isNewMsg:extra.isNewMsg!==false,type:extra.type||'chat'};
 for(const key of ['body','caption','contact','name','formattedTitle'])Object.defineProperty(message,key,{get(){throw Error('Private field must not be read: '+key);}});
 return message;
}
Msg._models=[model('public-existing-stale-new-flag')];
window.require=name=>{
 if(name==='WAWebSocketModel')return{Socket};
 if(name==='WAWebCollections')return{Msg,Chat};
 if(name==='WAWebChatCollection')return{ChatCollection:{_models:[chat]}};
 if(name==='WAWebFrontendChatGetters')return{getShouldAppearInList:value=>!value.excluded};
 throw Error('unavailable native module');
};
window.fixture={
 add(key,extra={}){const message=model(key,extra);Msg._models.push(message);Msg.emit('add',message);if(message.isNewMsg&&message.id.fromMe===false&&message.type==='chat')unread++;return true;},
 existing(){Msg.emit('add',Msg._models[0]);},
 state(value,synced=Socket.hasSynced){Socket.state=value;Socket.hasSynced=synced;Socket.emit('change:state',Socket,value);Socket.emit('change:hasSynced',Socket,synced);},
 active(){const value=window[Symbol.for('free.rebuild.whatsapp.activity.v1')];return !!value?.active&&value.synced===true;}
};
</script></body>`;

(async () => {
  const env = { ...process.env, FREE_REBUILD_DATA_DIR: profile };
  for (const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION']) delete env[key];
  app = await pw._electron.launch({ executablePath: path.join(root, 'runtime/electron.exe'), cwd: root, env });
  page = await app.firstWindow(); page.setDefaultTimeout(12000); page.on('pageerror', e => errors.push(e.message)); await page.getByTestId('platform-demo').waitFor();
  assert.equal(path.resolve((await state()).runtime.dataDir), profile);
  await app.context().route('https://web.whatsapp.com/**', route => route.fulfill({ status: 200, contentType: 'text/html;charset=utf-8', body: fixture }));
  await app.evaluate(({ Notification, ipcMain }) => {
    globalThis.activityOSNotices = []; globalThis.activityLastWire = null;
    Notification.isSupported = () => true;
    Notification.prototype.show = function () { globalThis.activityOSNotices.push({ silent: this.silent, title: this.title }); globalThis.activityLastNotification=this; };
    ipcMain.on('free:wa:activity', (event, payload) => { if (payload.events?.length) globalThis.activityLastWire = { senderId: event.sender.id, payload: JSON.parse(JSON.stringify(payload)) }; });
  });
  await page.evaluate(() => { window.activityNotices = []; free.onNotice(payload => window.activityNotices.push(payload)); HTMLMediaElement.prototype.play = function () { return Promise.resolve(); }; });
  await page.evaluate(() => free.invoke('saveSettings', { messageSound: true, messageNotice: 'always' }));
  const accounts = [];
  for (const platform of ['whatsapp','whatsapp-pure']) {
    const before = new Set(app.context().pages());
    await page.evaluate(platform => free.invoke('saveAccount', { platform, name: 'Public ' + platform }), platform);
    const id = (await state()).selectedId;
    await page.getByTestId('nav-workspace').click();
    const guest = await until(() => app.context().pages().find(candidate => candidate !== page && !before.has(candidate) && !candidate.isClosed()));
    await guest.locator('h1').waitFor(); await until(() => guest.evaluate(() => fixture.active()));
    await until(async () => (await state()).runtime.accountStates[id]?.state === 'connected'); accounts.push({ id, platform, guest });
  }
  assert.equal(await soundCount(), 0); assert.equal(await noticeCount(), 0);
  for (const account of accounts) { assert.equal(await account.guest.locator('#main').count(), 0); await account.guest.evaluate(() => { fixture.existing(); fixture.add('public-history', { isNewMsg: false }); fixture.add('public-self', { fromMe: true }); }); }
  await wait(350); assert.equal(await soundCount(), 0); assert.equal(await noticeCount(), 0);
  pass('both-variants-initial-history-own-and-stale-flags-never-create-arrival-or-os-notice');

  const [a, b] = accounts; assert.equal((await state()).selectedId, b.id);
  // Wait for a genuine aggregate read, then add an unmounted arrival inside
  // the old one-second throttle window. No DOM mutation can refresh this badge.
  const previousRead = await a.guest.evaluate(() => window.fixtureUnreadReadAt || 0);
  await until(() => a.guest.evaluate(previous => window.fixtureUnreadReadAt > previous, previousRead));
  const arrivalAt = await a.guest.evaluate(() => { const at=performance.timeOrigin+performance.now();fixture.add('public-new-arrival-1');return at; });
  await until(async () => (await state()).runtime.newMessages[a.id] === 1);
  await until(async () => (await state()).runtime.nativeUnread[a.id]?.count === 4);
  assert.equal(await tab(a.id).locator('.unread-badge').innerText(), '4');
  fastUnreadLatencyMs = Date.now() - arrivalAt;
  assert.ok(fastUnreadLatencyMs < 800, 'Native arrival must refresh actual unread promptly instead of waiting for the old polling gate: '+fastUnreadLatencyMs+'ms');
  pass('unmounted-native-arrival-refreshes-actual-aggregate-and-badge-within-800ms-after-fresh-read');
  await until(async () => await soundCount() === 1 && await noticeCount() === 1);
  assert.equal((await state()).selectedId, b.id); assert.equal(await a.guest.locator('#main').count(), 0);
  const capturedWire = await app.evaluate(() => globalThis.activityLastWire); assert.ok(capturedWire?.payload?.events?.length);
  assert.deepEqual(Object.keys(capturedWire.payload.events[0]).sort(), ['count','messageType','sequence']);
  assert.ok(!JSON.stringify(capturedWire.payload).includes('10001@'));
  await a.guest.evaluate(() => fixture.add('public-new-arrival-1')); await wait(350);
  assert.equal(await soundCount(), 1); assert.equal(await noticeCount(), 1); assert.equal((await state()).runtime.newMessages[a.id], 1);
  pass('background-native-add-without-open-conversation-reaches-observed-count-sound-and-notice-once');

  await page.evaluate(() => free.invoke('saveSettings', { messageSound: false, messageNotice: 'off' }));
  await a.guest.evaluate(() => fixture.add('public-new-policy-off'));
  await until(async () => (await state()).runtime.newMessages[a.id] === 2); assert.equal(await soundCount(), 1); assert.equal(await noticeCount(), 1);
  await page.evaluate(() => free.invoke('saveSettings', { messageSound: true, messageNotice: 'always' }));
  pass('sound-and-os-notice-preferences-affect-real-native-event-path-independently-of-count');

  for (const [nativeState, expected] of [['TIMEOUT','offline'],['UNPAIRED','login-required'],['UNRECOGNIZED_FUTURE_STATE','unknown']]) {
    await a.guest.evaluate(value => fixture.state(value), nativeState);
    await until(async () => (await state()).runtime.accountStates[a.id]?.state === expected);
    assert.equal(await tab(a.id).evaluate(el => el.classList.contains('account-not-running')), true);
  }
  await wait(1100); assert.equal((await state()).runtime.accountStates[a.id].state, 'unknown');
  const beforeReconnectSound = await soundCount(), beforeReconnectNotice = await noticeCount();
  await a.guest.evaluate(() => { fixture.state('CONNECTED', false); fixture.add('public-reconnect-history'); fixture.state('CONNECTED', true); });
  await until(() => a.guest.evaluate(() => fixture.active())); await until(async () => (await state()).runtime.accountStates[a.id]?.state === 'connected');
  await wait(350); assert.equal(await soundCount(), beforeReconnectSound); assert.equal(await noticeCount(), beforeReconnectNotice);
  await a.guest.evaluate(() => fixture.add('public-after-reconnect'));
  await until(async () => await soundCount() === beforeReconnectSound + 1 && await noticeCount() === beforeReconnectNotice + 1);
  pass('native-disconnect-unpaired-unknown-stay-gray-dom-ready-cannot-overwrite-and-resync-does-not-notify-history');

  const beforeReloadSound = await soundCount(), beforeReloadNotice = await noticeCount();
  await a.guest.reload({ waitUntil: 'domcontentloaded' }); await until(() => a.guest.evaluate(() => fixture.active()));
  await app.evaluate(({ ipcMain, webContents }, old) => { const contents = webContents.fromId(old.senderId); if (!contents) throw Error('same view must remain after document reload'); ipcMain.emit('free:wa:activity', { sender: contents, senderFrame: contents.mainFrame }, old.payload); }, capturedWire);
  await wait(350); assert.equal(await soundCount(), beforeReloadSound); assert.equal(await noticeCount(), beforeReloadNotice);
  await a.guest.evaluate(() => fixture.add('public-new-page-sequence-one'));
  await until(async () => await soundCount() === beforeReloadSound + 1 && await noticeCount() === beforeReloadNotice + 1);
  assert.equal((await state()).selectedId, b.id);
  pass('reload-changes-host-nonce-old-page-packets-cannot-notify-or-consume-new-sequence');

  await tab(a.id).locator('.account-tab-name').click(); await until(async () => (await state()).selectedId === a.id);
  assert.equal((await state()).runtime.accountStates[b.id].state, 'connected');
  assert.equal(await tab(a.id).evaluate(el => el.classList.contains('account-running-current')), true);
  assert.equal(await tab(b.id).evaluate(el => el.classList.contains('account-running')), true);
  // Reproduce the observed Windows ordering: a successful show call followed
  // by asynchronous WPN_E_NOTIFICATION_TYPE_DISABLED. Never touch OS policy.
  await page.getByTestId('nav-settings').click();
  await page.locator('#setting-theme').selectOption('dark');
  await app.evaluate(()=>{globalThis.activityLastNotification.emit('show');globalThis.activityLastNotification.emit('failed',{},'Notification failed - private-name (HRESULT: -2143420140)');});
  await until(async()=>(await state()).runtime.notificationFailure?.code==='HRESULT_803E0114');
  await until(async()=>(await page.locator('#setting-message-notice-status').textContent()).includes('Windows'));
  assert.equal(await page.locator('#setting-theme').inputValue(),'dark','失败反馈不得覆盖未保存设置');
  assert.equal((await state()).settings.theme,'light');
  const notificationLog=fs.readFileSync(path.join(profile,'logs/main.log'),'utf8');
  assert.ok(notificationLog.includes('notification-failed'));assert.ok(notificationLog.includes('HRESULT_803E0114'));assert.ok(!notificationLog.includes('private-name'));
  pass('asynchronous-windows-rejection-persists-in-settings-and-safe-log-without-overwriting-dirty-input');
  assert.deepEqual(errors, []); passed = true;
})().catch(e => { error = e.stack; console.error(error); process.exitCode = 1; }).finally(async () => {
  if (app) await app.close().catch(() => {});
  const sourceAfter = hashes(), changed = sourceFiles.filter(file => sourceBefore[file] !== sourceAfter[file]);
  if (changed.length) { passed = false; process.exitCode = 1; error += '\nProduction source changed during test: ' + changed.join(','); }
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed, checks, error, errors, fastUnreadLatencyMs, profile, sourceBefore, sourceAfter, sourceChanged: changed, realDataTouched: false, originalExecuted: false, realWhatsAppAccepted: false, realMessageSent: false, externalApiCalled: false, nativeOSToastsAndSoundSuppressed: true, publicContractSource: 'output/acceptance/whatsapp-activity-source/source.json' }, null, 2));
  console.log(JSON.stringify({ passed, checks, output }));
});
