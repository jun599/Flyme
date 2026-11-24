'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { resolveAccountStatus } = require('../src/account-status.cjs');
const source = fs.readFileSync(require.resolve('../src/main.cjs'), 'utf8');

function section(first, last) {
  const start = source.indexOf(first), end = source.indexOf(last, start + first.length);
  assert.ok(start >= 0 && end > start, 'Missing production section: ' + first);
  return source.slice(start, end);
}
function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}
function fixture() {
  const account = { id: 'signal-a', platform: 'signal', isOff: false, proxy: { enabled: false } };
  const calls = [], events = [];
  const snapshots = new Map([[account.id, { status: 'ready', open: true, linked: true, unread: 3, generation: 'generation-a', error: '', context: { conversationId: 'conversation-a', conversationTitle: 'Local fixture', conversationType: 'private' } }]]);
  const scope = {
    PLATFORMS: [{ id: 'signal', name: 'Signal', available: true, kind: 'native' }],
    store: { state: { selectedId: account.id, accounts: [account], settings: {} }, effectiveTranslation: () => ({ incoming: true, outgoing: true }) },
    signalClients: {
      presentation: null,
      snapshot: id => snapshots.get(id) || { status: 'closed', open: false, linked: false, unread: null },
      ensureStarted: async id => { calls.push(['start', id]); return snapshots.get(id); },
      setPresentation: async (id, bounds, options) => { scope.signalClients.presentation = id; calls.push(['present', id, bounds, options]); },
      stop: async id => { calls.push(['stop', id]); snapshots.delete(id); },
      openAccountIds: () => [...snapshots.keys()]
    },
    signalRuntime: { available: true },
    views: new Map(), viewPromises: new Map(), viewOperations: new Map(), viewErrorScopes: new WeakMap(), viewCreationErrors: new Map(),
    nativeUnread: new Map(), viewOperationSerial: 0, activationTicket: 0,
    signalViewReports: new Map(), signalReportedSelection: null,
    currentView: null, shown: true, quitting: false, nativeModalDepth: 0,
    bounds: { x: 200, y: 100, width: 800, height: 600 },
    win: { isDestroyed: () => false, isVisible: () => true, isMinimized: () => false, isFocused: () => true, getContentSize: () => [1100, 800], webContents: { send: (channel, value) => events.push({ channel, value }) } },
    resolveAccountStatus,
    accountById: id => { const result = scope.store.state.accounts.find(item => item.id === id); if (!result) throw Error('账号不存在'); return result; },
    assertAccountPlatformAvailable() {},
    getView: async () => { throw Error('A native account entered WebContentsView creation'); },
    session: { fromPartition: () => { throw Error('A native account requested a web session'); } },
    detachView: () => { scope.currentView = null; return scope.signalClients.setPresentation(null); },
    fitView() {}, reportView() {}, schedulePlatformBackground() {}, requestNativeUnread() {},
    scopedViewFailure: error => error, sendState() {}, showError: error => { throw error; },
    publishViewPresentation() {}, recordDiagnostic() {},
    reportSignal: () => {},
    presentSignal: async ({ focus = false } = {}) => scope.signalClients.setPresentation(scope.store.state.selectedId, scope.bounds, { focus })
  };
  vm.createContext(scope);
  return { scope, account, calls, snapshots, events };
}

test('available Signal accounts never enter the browser background warmup queue', () => {
  const h = fixture();
  vm.runInContext(section('function orderedBackgroundAccounts(', 'function schedulePlatformBackground('), h.scope);
  assert.equal(h.scope.orderedBackgroundAccounts('signal').length, 0);
});

test('Signal ready and linked status does not claim a verified server connection', () => {
  const h = fixture();
  vm.runInContext(section('function accountState(', 'function orderedBackgroundAccounts('), h.scope);
  const status = h.scope.accountState(h.account);
  assert.equal(status.running, true);
  assert.equal(status.connected, null);
  assert.match(status.label, /Signal/);
  assert.match(status.label, /未验证|未确认/);
  h.snapshots.get(h.account.id).linked = false;
  assert.equal(h.scope.accountState(h.account).state, 'login-required');
  h.snapshots.get(h.account.id).linked = null;
  assert.equal(h.scope.accountState(h.account).state, 'loading');
});

test('a direct native createView request refuses before allocating a web session', async () => {
  const h = fixture();
  vm.runInContext(section('async function createView(', 'function scopedViewFailure('), h.scope);
  await assert.rejects(h.scope.createView(h.account.id), /Signal.*子客户端|原生/);
});

test('native activation starts and presents its child without a WebContentsView', async () => {
  const h = fixture();
  vm.runInContext(section('async function activate(', 'function destroyView('), h.scope);
  await h.scope.activate(h.account.id);
  assert.ok(h.calls.some(([action, id]) => action === 'start' && id === h.account.id));
  assert.ok(h.calls.some(([action, id]) => action === 'present' && id === h.account.id));
  assert.equal(h.scope.views.size, 0);
});

test('a late native startup cannot present after selection or visibility changes', async () => {
  for (const change of ['selection', 'hidden']) {
    const h = fixture(), pending = deferred();
    h.scope.signalClients.ensureStarted = () => pending.promise;
    vm.runInContext(section('async function activate(', 'function destroyView('), h.scope);
    const task = h.scope.activate(h.account.id);
    await Promise.resolve();
    if (change === 'selection') h.scope.store.state.selectedId = 'another-account';
    else h.scope.shown = false;
    pending.resolve(h.snapshots.get(h.account.id));
    await task;
    assert.equal(h.calls.some(([action, id]) => action === 'present' && id === h.account.id), false);
  }
});

test('WhatsApp and Telegram navigation complete while the first hidden Signal window is attaching', async () => {
  const { SignalClients } = require('../src/signal-client.cjs');
  const h = fixture(), attach = deferred();
  const clients = h.scope.signalClients = new SignalClients({});
  clients.nativeTask = attach.promise;
  clients.records.set(h.account.id, { attached: false, visibility: 'hidden' });
  h.scope.win.contentView = { removeChildView() {}, addChildView() {} };
  h.scope.getView = async id => h.scope.views.get(id);
  vm.runInContext(section('function detachView()', 'function reserveNativeModal()') +
    section('async function activate(', 'function destroyView('), h.scope);
  try {
    for (const platform of ['whatsapp', 'telegram-z']) {
      const id = 'web-' + platform;
      const record = { id, view: { webContents: { isDestroyed: () => false } } };
      h.scope.store.state.accounts.push({ id, platform, isOff: false });
      h.scope.views.set(id, record);
      h.scope.store.state.selectedId = id;
      const activating = h.scope.activate(id);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(h.scope.currentView, record, 'web account should already be visible: ' + platform);
      await activating;
    }
  } finally { attach.resolve(); }
});

test('failed Signal startup leaves an existing WhatsApp session intact and reports only on Signal', async () => {
  const h = fixture();
  const whatsapp = { id: 'whatsapp-a', platform: 'whatsapp', isOff: false };
  const contents = { isDestroyed: () => false, isLoading: () => false };
  const record = { id: whatsapp.id, view: { webContents: contents }, error: '' };
  h.scope.store.state.accounts.push(whatsapp);
  h.scope.views.set(whatsapp.id, record);
  h.scope.currentView = record;
  h.scope.reportedViewErrors = new WeakSet();
  h.scope.diagnosticErrorCode = () => 'UNAVAILABLE';
  h.scope.scopedViewFailure = (error, operation) => { h.scope.viewErrorScopes.set(error, operation); return error; };
  h.scope.signalClients.ensureStarted = async () => { throw Error('Signal fixture startup failed'); };
  vm.runInContext(section('function accountState(', 'function orderedBackgroundAccounts(') + section('async function activate(', 'function destroyView(') + section('function showError(', 'function applyTheme('), h.scope);
  await assert.rejects(h.scope.activate(h.account.id).catch(error => { h.scope.showError(error); throw error; }), /Signal fixture startup failed/);
  assert.equal(h.scope.store.state.selectedId, h.account.id);
  assert.equal(h.scope.views.get(whatsapp.id), record);
  assert.equal(record.error, '');
  assert.equal(h.events.filter(event => event.channel === 'free:view' && event.value.error).every(event => event.value.accountId === h.account.id), true);
  h.scope.store.state.selectedId = whatsapp.id;
  h.scope.getView = async id => h.scope.views.get(id);
  let attached;
  h.scope.win.contentView = { addChildView: view => { attached = view; } };
  await h.scope.activate(whatsapp.id);
  assert.equal(attached, record.view);
  assert.equal(h.scope.currentView, record);
});

test('native navigation rejects web operations and refuses to reopen a closed client implicitly', async () => {
  const h = fixture();
  vm.runInContext('this.navigate=({' + section('  navigate:async (', '  checkProxyAvailable:') + '}).navigate;', h.scope);
  await assert.rejects(h.scope.navigate({ command: 'home' }), /Signal.*不支持|原生/);
  h.snapshots.clear();
  await assert.rejects(h.scope.navigate({ command: 'reload', requireOpen: true }), /已经关闭/);
  assert.equal(h.calls.length, 0);
});

test('the explicit Signal restart waits for helper recovery and rechecks the selected account', async () => {
  for (const changed of [false, true]) {
    const h = fixture(), entered = deferred(), release = deferred();
    h.scope.closeAccount = async id => { h.calls.push(['stop', id]); };
    h.scope.signalClients.recoverPresenter = async () => { entered.resolve(); await release.promise; };
    h.scope.activate = async id => { h.calls.push(['activate', id]); };
    vm.runInContext('this.navigate=({' + section('  navigate:async (', '  checkProxyAvailable:') + '}).navigate;', h.scope);
    const restart = h.scope.navigate({command:'reload',accountId:h.account.id});
    await entered.promise;
    assert.deepEqual(h.calls,[['stop',h.account.id]]);
    if (changed) h.scope.store.state.selectedId = 'another-account';
    release.resolve();
    if (changed) {
      await assert.rejects(restart,/当前账号已变化/);
      assert.deepEqual(h.calls,[['stop',h.account.id]]);
    } else {
      assert.equal((await restart).refreshMode,'signal-restarted');
      assert.deepEqual(h.calls.map(([action])=>action),['stop','start','activate']);
    }
  }
});

test('single and batch Signal suspension never claim closed while stopping the child fails', async () => {
  for (const batch of [false, true]) {
    const h = fixture();
    h.scope.store.mutate = (action, input) => {
      assert.equal(action, 'suspendAccount');
      h.scope.accountById(input.id).isOff = true;
    };
    h.scope.closeAccount = async () => { throw Error('Child is still alive'); };
    vm.runInContext('this.actions=({' + section('  suspendAccount:', '  captureView:') + section('  accountAction:async ', '  getAIHistory:') + '});', h.scope);
    const input = batch ? { command: 'suspendAll', platform: 'signal' } : { id: h.account.id };
    await assert.rejects(h.scope.actions[batch ? 'accountAction' : 'suspendAccount'](input), /Child is still alive/);
    assert.equal(h.account.isOff, false);
    assert.equal(h.scope.signalClients.snapshot(h.account.id).open, true);
  }
});

test('native presentation follows host visibility and clamps bounds without taking focus on resize', async () => {
  const h = fixture();
  vm.runInContext(section('function presentSignal(', 'function reportView('), h.scope);
  h.scope.bounds = { x: -2, y: 100, width: 2000, height: 900 };
  await h.scope.presentSignal();
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls.at(-1))), ['present', h.account.id, { x: 0, y: 100, width: 1100, height: 700 }, { focus: false }]);
  h.scope.nativeModalDepth = 1;
  await h.scope.presentSignal({ focus: true });
  assert.equal(h.calls.at(-1)[1], null);
  h.scope.nativeModalDepth = 0;
  h.scope.win.isMinimized = () => true;
  await h.scope.presentSignal({ focus: true });
  assert.equal(h.calls.at(-1)[1], null);
});

test('Signal view reports bind conversation identity to the actual child generation', () => {
  const h = fixture();
  vm.runInContext(section('function accountState(', 'function orderedBackgroundAccounts(') + section('function reportSignal(', 'function presentSignal('), h.scope);
  h.scope.reportSignal(h.account.id);
  const first = h.events.find(event => event.channel === 'free:view').value;
  assert.equal(first.kind, 'native');
  assert.equal(first.viewId, 'generation-a');
  assert.equal(first.nativeUnread.count, 3);
  assert.equal(Object.hasOwn(first, 'url'), false);
  h.scope.reportSignal(h.account.id);
  assert.equal(h.events.length, 1, 'Unchanged native reports must not create a renderer layout loop');
  h.snapshots.get(h.account.id).generation = 'generation-b';
  h.scope.reportSignal(h.account.id);
  assert.notEqual(h.events.at(-1).value.conversationKey, first.conversationKey);
});

test('twenty unread changes use only account updates while lifecycle changes refresh the window list', () => {
  const h=fixture(), snapshot=h.snapshots.get(h.account.id);
  let full=0;h.scope.sendState=()=>{full++;};
  vm.runInContext(section('function accountState(', 'function orderedBackgroundAccounts(') + section('function reportSignal(', 'function presentSignal('),h.scope);
  h.scope.reportSignal(h.account.id);
  assert.equal(full,1);
  for(let count=4;count<24;count++){snapshot.unread=count;h.scope.reportSignal(h.account.id);}
  assert.equal(h.events.length,21);
  assert.ok(h.events.slice(1).every(({value})=>value.kind==='unread'&&!Object.hasOwn(value,'conversationKey')));
  assert.equal(full,1);
  snapshot.open=false;snapshot.status='closed';
  h.scope.reportSignal(h.account.id);
  assert.equal(full,2);
});

test('native readiness reports preserve a host presentation failure until it is cleared', () => {
  const h = fixture();
  vm.runInContext(section('function accountState(', 'function orderedBackgroundAccounts(') + section('function reportSignal(', 'function presentSignal('), h.scope);
  h.scope.viewCreationErrors.set(h.account.id, 'Native bounds operation failed');
  h.scope.reportSignal(h.account.id);
  assert.equal(h.events.at(-1).value.error, 'Native bounds operation failed');
  assert.equal(h.events.at(-1).value.accountState.state, 'error');
  h.scope.viewCreationErrors.delete(h.account.id);
  h.scope.reportSignal(h.account.id);
  assert.equal(h.events.at(-1).value.error, '');
  assert.notEqual(h.events.at(-1).value.accountState.state, 'error');
});

test('quitting waits for children and rejects a failed stop while any owned child is alive', async () => {
  const h = fixture(), pending = deferred(), diagnostics = [];
  h.scope.signalClients.closeAll = () => pending.promise;
  h.scope.recordDiagnostic = (...args) => diagnostics.push(args);
  h.scope.diagnosticErrorCode = () => 'UNAVAILABLE';
  vm.runInContext(section('async function closeSignalClientsForQuit(', 'function recordDiagnostic('), h.scope);
  let done = false;
  const task = h.scope.closeSignalClientsForQuit().then(() => { done = true; });
  await Promise.resolve();
  assert.equal(done, false);
  pending.resolve();
  await task;
  h.scope.signalClients.closeAll = async () => { throw Error('Cannot stop child'); };
  await assert.rejects(h.scope.closeSignalClientsForQuit(), /仍未退出/);
  assert.equal(diagnostics.at(-1)[1], 'signal-close-failed');
  h.snapshots.clear();
  // With all owned HWNDs gone, helper/cache failure is recorded but cannot keep
  // the application permanently alive. It is not reported as clean shutdown.
  await h.scope.closeSignalClientsForQuit();
  assert.equal(diagnostics.length, 2);
});

test('one recovered cache writer cannot hide another platform cache failure', () => {
  const h = fixture();
  Object.assign(h.scope, { translationCacheErrors: new Map(), translationCacheFailureCode: '', translationCacheWarning: '', diagnosticErrorCode: error => error.code });
  vm.runInContext(section('function onTranslationCacheState(', 'function requireTaskMedia('), h.scope);
  h.scope.onTranslationCacheState({ code: 'WEB_CACHE' });
  h.scope.onTranslationCacheState({ code: 'SIGNAL_CACHE' }, 'signal:a');
  h.scope.onTranslationCacheState(null, 'signal:a');
  assert.match(h.scope.translationCacheWarning, /WEB_CACHE/);
  h.scope.onTranslationCacheState({ code: 'SIGNAL_CACHE' }, 'signal:a');
  h.scope.onTranslationCacheState(null);
  assert.match(h.scope.translationCacheWarning, /SIGNAL_CACHE/);
  h.scope.onTranslationCacheState(null, 'signal:a');
  assert.equal(h.scope.translationCacheWarning, '');
});
