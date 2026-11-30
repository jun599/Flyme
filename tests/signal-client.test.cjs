'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { once } = require('node:events');
const path = require('node:path');
const { SignalClients, signalProfileDirectory } = require('../src/signal-client.cjs');
const { SignalWindowHost } = require('../src/signal-window.cjs');

const fixture = path.join(__dirname, 'fixtures/signal-client-process.cjs');
function setup(t, options = {}) {
  const directory = fs.mkdtempSync(path.join(__dirname, '../output/signal-client-'));
  const events = [], sessions = new Map(), windows = new Map();
  const presenter = {
    async attach(id, info) {
      if (options.beforeAttach) await options.beforeAttach();
      assert.equal(windows.has(id), false);
      windows.set(id, { ...info, visible: false });
      return { attached: true, isolated: true, parked: true, visible: false };
    },
    async bounds(id, bounds) { Object.assign(windows.get(id), { bounds }); },
    async visible(id, visible) { windows.get(id).visible = visible; return { visible, isolated: !visible, parked: !visible }; },
    async focus(id) { assert.equal(windows.get(id).visible, true); },
    async focusState() { return { id: null }; },
    joinAfterClientExit(_id, attachment) { return attachment; },
    async detach(id) { windows.delete(id); },
    async close() { windows.clear(); }
  };
  const runtime = { executable: process.execPath, args: [fixture, ...(options.args || [])] };
  const manager = new SignalClients({
    dataDirectory: directory,
    runtime,
    getAccount: id => ({ id, platform: 'signal', isOff: false, proxy: { enabled: false } }),
    createSession: id => {
      const session = { revision: 1, deactivated: 0, closed: 0,
        configure() { return ++this.revision; }, deactivate() { this.deactivated++; },
        changeConversation(id) { this.conversationId = id; },
        request() { this.requests = (this.requests || 0) + 1; return { text: 'test translation' }; },
        async clearCache() {}, async close() { this.closed++; }
      };
      sessions.set(id, session); return session;
    },
    createPresenter: () => presenter,
    onChange: (id, state) => events.push({ id, ...state }),
    startupTimeout: options.startupTimeout || 5000,
    shutdownTimeout: 1000
  });
  t.after(async () => { await manager.closeAll(); });
  return { directory, manager, sessions, windows, events, presenter, runtime };
}
function gate() { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; }

test('cancelled component update lets a late writer finish and reopens its original account once', async t => {
  const {manager} = setup(t);
  await manager.ensureStarted('late');
  const old = manager.records.get('late');
  manager.shutdownTimeout = 80;
  const notify = old.registration.notify;
  old.registration.notify = (event, payload) => { if (event !== 'shutdown') notify(event,payload); };
  await assert.rejects(manager.pauseForUpdate({component:true}), /正常退出超时/);
  await manager.resumeAfterUpdate(() => true);
  await assert.rejects(manager.ensureStarted('late'), /保存账号数据/);
  assert.equal(manager.snapshot('late').pid,old.child.pid);
  notify('shutdown');
  await old.resumeOnExit;
  assert.equal(manager.snapshot('late').status,'ready');
  assert.notEqual(manager.snapshot('late').generation,old.generation);
  assert.equal(manager.records.get('late').profile,old.profile);
});

test('Signal component handoff retires the native helper and reopens only still-requested account profiles', async t => {
  const {manager, presenter, directory} = setup(t, {args:['--linked']});
  let retired = false;
  presenter.retireAfterClientsExit = async () => {
    assert.deepEqual(manager.openAccountIds(), []);
    retired = true;
  };
  await Promise.all(['one','two'].map(id => manager.ensureStarted(id)));
  await eventually(() => manager.snapshot('one').linked === true);
  const old = manager.snapshot('one').generation;
  await manager.pauseForUpdate({component:true});
  assert.equal(retired, true);
  assert.equal(manager.presenter, null);
  await manager.stop('two');
  await manager.resumeAfterUpdate(() => true, {verifyLinked:true});
  assert.deepEqual(manager.openAccountIds(), ['one']);
  assert.equal(manager.snapshot('one').linked, true);
  assert.notEqual(manager.snapshot('one').generation, old);
  const owner = JSON.parse(fs.readFileSync(path.join(signalProfileDirectory(directory,'one'),'fixture-owner.json')));
  assert.equal(owner.accountId,'one');
});

test('cold launches are limited to two and the latest queued selection takes the next slot', async t => {
  const release = gate();
  const {manager, sessions} = setup(t, {beforeAttach: () => release.promise});
  const starts = ['a','b','c','d','e'].map(id => manager.ensureStarted(id));
  const again = manager.ensureStarted('c');
  assert.equal(again, starts[2], 'Repeated selection must share the pending launch');
  try {
    await eventually(() => sessions.size >= 2);
    assert.deepEqual([...sessions.keys()], ['a','b']);
  } finally { release.resolve(); await Promise.all(starts); }
  assert.equal([...sessions.keys()][2], 'c');
  assert.equal(sessions.size, 5);
  assert.equal(new Set(manager.openAccountIds().map(id => manager.snapshot(id).pid)).size, 5);
});

test('accepted child drains its profile after losing the authenticated socket before reopening', async t => {
  const {directory, manager} = setup(t, {args: ['--drain-after-disconnect']});
  const running = await manager.ensureStarted('a');
  const record = manager.records.get('a');
  await record.registration.close();
  const reopened = await manager.ensureStarted('a');
  assert.notEqual(reopened.pid, running.pid);
  assert.equal(fs.readFileSync(path.join(signalProfileDirectory(directory, 'a'), 'fixture-drained'), 'utf8'), String(running.pid));
});

test('same open request waits for a prior managed instance to release the profile', async t => {
  const {directory, manager} = setup(t, {args: ['--profile-busy-once']});
  const result = await manager.ensureStarted('a');
  assert.equal(result.status, 'ready');
  assert.notEqual(result.pid, Number(fs.readFileSync(path.join(signalProfileDirectory(directory, 'a'), 'fixture-busy'))));
});

for (const retry of [false,true]) {
  test('update waits for the pending ' + (retry ? 'retry' : 'initial') + ' launch to exit before releasing its profile', async t => {
    const {manager,sessions} = setup(t,{args:retry ? ['--profile-busy-once'] : []});
    const entered = gate(), register = manager.bridge.register.bind(manager.bridge);
    let attempts = 0;
    manager.bridge.register = (...args) => {
      if (++attempts === (retry ? 2 : 1)) entered.resolve();
      return register(...args);
    };
    const opening = assert.rejects(manager.ensureStarted('pending'),/关闭/);
    await entered.promise;
    const record = manager.records.get('pending');
    assert.equal(record.child.pid,undefined);
    await manager.pauseForUpdate();
    await opening;
    assert.equal(record.exited,true);
    assert.equal(sessions.get('pending').closed,1);
    assert.deepEqual(manager.openAccountIds(),[]);
    await manager.resumeAfterUpdate(() => true);
    assert.equal(manager.snapshot('pending').status,'ready');
    assert.equal(manager.records.get('pending').profile,record.profile);
  });
}

test('returning to a connected client repairs a hidden HWND without restarting that account', async t => {
  const {manager, windows, presenter} = setup(t);
  const {pid} = await manager.ensureStarted('a');
  const bounds = {x:0,y:0,width:800,height:600};
  presenter.bounds = async id => ({visible:windows.get(id).visible});
  await manager.setPresentation('a', bounds);
  windows.get('a').visible = false;
  await manager.setPresentation('a', bounds);
  assert.equal(windows.get('a').visible, true);
  assert.equal(manager.snapshot('a').pid, pid);
});

test('update preparation stops owned Signal processes and blocks relaunch until rollback', async t => {
  const { manager } = setup(t);
  await Promise.all([manager.ensureStarted('first'), manager.ensureStarted('second')]);
  const first = manager.records.get('first'), profile = first.profile;
  const stopping = manager.pauseForUpdate();
  await assert.rejects(manager.ensureStarted('third'), /更新/);
  await stopping;
  assert.deepEqual(manager.openAccountIds(), []);
  await assert.rejects(manager.ensureStarted('first'), /更新/);
  await manager.resumeAfterUpdate(id => id === 'first');
  assert.deepEqual(manager.openAccountIds(), ['first']);
  assert.notEqual(manager.records.get('first'), first);
  assert.equal(manager.records.get('first').profile, profile);
});

test('update preparation times out without terminating an authenticated client still saving', async t => {
  const { manager } = setup(t);
  manager.shutdownTimeout = 60;
  await manager.ensureStarted('busy');
  const record = manager.records.get('busy'), notify = record.registration.notify;
  record.registration.notify = (event, payload) => {
    if (event !== 'shutdown') return notify(event, payload);
  };
  try {
    await assert.rejects(manager.pauseForUpdate(), /正常退出超时/);
    assert.equal(manager.snapshot('busy').open, true);
    await manager.resumeAfterUpdate(() => true);
    assert.equal(manager.records.get('busy').child.pid, record.child.pid);
  } finally {
    record.registration.notify = notify;
    await manager.stop('busy');
  }
});
async function eventually(predicate) {
  const deadline = Date.now() + 3000;
  while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(predicate(), true, 'Expected the bounded native focus observation');
}

test('native keyboard focus is reported independently of account visibility, including loss of foreground', async t => {
  const { manager, presenter } = setup(t);
  let focusedId = null;
  presenter.focusState = async () => ({ id: focusedId });
  await manager.ensureStarted('a');
  const notifications = [], record = manager.records.get('a'), notify = record.registration.notify;
  record.registration.notify = (name, payload) => { if (name === 'focus') notifications.push(payload.focused); return notify(name, payload); };
  await manager.setPresentation('a', { x: 0, y: 0, width: 800, height: 600 });
  assert.deepEqual(notifications, [], 'Visible alone must not imply keyboard focus');
  focusedId = 'a';
  await eventually(() => notifications.at(-1) === true);
  focusedId = null;
  await eventually(() => notifications.at(-1) === false);
  focusedId = 'a';
  await eventually(() => notifications.at(-1) === true);
  await manager.setPresentation(null);
  assert.deepEqual(notifications, [true, false, true, false]);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.deepEqual(notifications, [true, false, true, false], 'A stale native focus HWND cannot reactivate a hidden account');
});

test('pointer focus is limited to the currently presented client and uses native pointer validation', async t => {
  const { manager, presenter } = setup(t);
  await Promise.all([manager.ensureStarted('a'), manager.ensureStarted('b')]);
  assert.equal(typeof manager.focusFromPointer, 'function');
  assert.equal(await manager.focusFromPointer('a'), false, 'Connected but hidden is not interactive');
  const bounds = { x: 0, y: 0, width: 800, height: 600 };
  await manager.setPresentation('a', bounds);
  const calls = [];
  let nativeFocus = 'a', acquired = true;
  presenter.focus = async (id, options) => { calls.push([id, options]); return { focused: acquired }; };
  presenter.focusState = async () => ({ id: nativeFocus });
  assert.equal(await manager.focusFromPointer('b'), false);
  assert.equal(await manager.focusFromPointer('missing'), false);
  assert.equal(await manager.focusFromPointer('a'), true);
  assert.deepEqual(calls, [['a', { pointerOnly: true }]]);
  assert.equal(manager.records.get('a').focused, true);
  acquired = false; nativeFocus = null;
  assert.equal(await manager.focusFromPointer('a'), false, 'A moved pointer or foreign foreground does not acquire focus');
  assert.equal(manager.records.get('a').focused, false);
  await manager.setPresentation(null);
  assert.equal(await manager.focusFromPointer('a'), false);
  assert.equal(calls.length, 2);
});

for (const barrier of ['hide', 'switch', 'hide-resume']) {
  test(`queued pointer focus is discarded after ${barrier}`, async t => {
    const { manager, presenter } = setup(t);
    await Promise.all([manager.ensureStarted('a'), manager.ensureStarted('b')]);
    assert.equal(typeof manager.focusFromPointer, 'function');
    const bounds = { x: 0, y: 0, width: 800, height: 600 };
    await manager.setPresentation('a', bounds);
    const entered = gate(), release = gate(), setBounds = presenter.bounds;
    let blocked = false, focuses = 0;
    presenter.bounds = async (id, value) => { if (!blocked) { blocked = true; entered.resolve(); await release.promise; } await setBounds(id, value); };
    presenter.focus = async () => { focuses++; return { focused: true }; };
    const resizing = manager.setPresentation('a', { ...bounds, width: 810 });
    await entered.promise;
    const focusing = manager.focusFromPointer('a');
    const changing = [manager.setPresentation(barrier === 'switch' ? 'b' : null, bounds)];
    if (barrier === 'hide-resume') changing.push(manager.setPresentation('a', bounds));
    release.resolve();
    await Promise.all([resizing, ...changing]);
    assert.equal(await focusing, false);
    assert.equal(focuses, 0, 'A stale click must not focus a modal, toolbar, or resumed generation');
  });
}

test('a closing client cannot consume a pointer focus request already queued before shutdown', async t => {
  const { manager, presenter } = setup(t);
  await manager.ensureStarted('a');
  assert.equal(typeof manager.focusFromPointer, 'function');
  const bounds = { x: 0, y: 0, width: 800, height: 600 };
  await manager.setPresentation('a', bounds);
  const entered = gate(), release = gate(), setBounds = presenter.bounds;
  let focuses = 0;
  presenter.bounds = async (id, value) => { entered.resolve(); await release.promise; await setBounds(id, value); };
  presenter.focus = async () => { focuses++; return { focused: true }; };
  const resizing = manager.setPresentation('a', bounds);
  await entered.promise;
  const focusing = manager.focusFromPointer('a'), stopping = manager.stop('a');
  release.resolve();
  await Promise.all([resizing, stopping]);
  assert.equal(await focusing, false);
  assert.equal(focuses, 0);
});

test('authenticated pointer focus errors fail their captured client without affecting another account', async t => {
  const { manager, presenter } = setup(t);
  await Promise.all([manager.ensureStarted('a'), manager.ensureStarted('b')]);
  await manager.setPresentation('a', { x: 0, y: 0, width: 800, height: 600 });
  presenter.focus = async () => { throw new Error('fixture pointer focus failed'); };
  manager.bridge.onPointerFocus('a');
  await eventually(() => /fixture pointer focus failed/.test(manager.snapshot('a').error) && !manager.snapshot('a').open);
  assert.equal(manager.snapshot('b').status, 'ready');
  assert.equal(manager.presenterError, undefined);
});

test('focus probe errors fail the owned presenter explicitly and close stops further probing', async t => {
  const { manager, presenter } = setup(t);
  let calls = 0;
  presenter.focusState = async () => { calls++; throw new Error('fixture native focus read failed'); };
  await manager.ensureStarted('a');
  await eventually(() => /fixture native focus read failed/.test(manager.snapshot('a').error) && !manager.snapshot('a').open);
  await assert.rejects(manager.ensureStarted('b'), /窗口组件故障/);
  await manager.closeAll();
  const closedCalls = calls;
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(calls, closedCalls);
});

test('a disconnected focus recipient fails only its own account', async t => {
  const { manager, presenter } = setup(t);
  await Promise.all([manager.ensureStarted('a'), manager.ensureStarted('b')]);
  await manager.setPresentation('a', { x: 0, y: 0, width: 800, height: 600 });
  const record = manager.records.get('a'), notify = record.registration.notify;
  record.registration.notify = (name, payload) => { if (name === 'focus') throw new Error('fixture focus socket closed'); return notify(name, payload); };
  presenter.focusState = async () => ({ id: record.attached ? 'a' : null });
  await eventually(() => /fixture focus socket closed/.test(manager.snapshot('a').error) && !manager.snapshot('a').open);
  assert.equal(manager.snapshot('b').status, 'ready');
  assert.equal(manager.presenterError, undefined);
});

test('two managed clients have independent profiles, processes and authenticated window identities', async t => {
  const { manager, directory, windows } = setup(t);
  await Promise.all([manager.ensureStarted('alpha'), manager.ensureStarted('beta')]);
  assert.notEqual(manager.snapshot('alpha').pid, manager.snapshot('beta').pid);
  for (const id of ['alpha', 'beta']) {
    const state = manager.snapshot(id);
    assert.equal(state.status, 'ready');
    assert.equal(state.open, true);
    assert.equal(windows.get(id).pid, state.pid);
    const owner = JSON.parse(fs.readFileSync(path.join(signalProfileDirectory(directory, id), 'fixture-owner.json')));
    assert.deepEqual(owner, { pid: state.pid, accountId: id });
    assert.equal(JSON.stringify(state).includes('token'), false);
  }
  await manager.stop('alpha');
  assert.equal(manager.snapshot('alpha').open, false);
  assert.equal(manager.snapshot('beta').open, true);
  assert.equal(fs.existsSync(signalProfileDirectory(directory, 'alpha')), true);
});

test('presentation switching hides old window, invalidates its outgoing work and keeps both processes', async t => {
  const { manager, sessions, windows } = setup(t);
  await Promise.all([manager.ensureStarted('a'), manager.ensureStarted('b')]);
  const bounds = { x: 20, y: 30, width: 800, height: 600 };
  await manager.setPresentation('a', bounds);
  assert.equal(windows.get('a').visible, true);
  await manager.setPresentation('b', bounds);
  assert.equal(windows.get('a').visible, false);
  assert.equal(windows.get('b').visible, true);
  assert.equal(sessions.get('a').deactivated > 0, true);
  await manager.setPresentation(null);
  assert.equal(windows.get('b').visible, false);
  assert.equal(manager.snapshot('a').open && manager.snapshot('b').open, true);
});

for (const stage of ['bounds', 'native show', 'renderer acknowledgement']) {
  test(`same-account resize during ${stage} preserves the first show and focus`, async t => {
    const { manager, presenter, windows } = setup(t);
    await Promise.all([manager.ensureStarted('a'), manager.ensureStarted('b')]);
    const entered = gate(), release = gate(), native = [], renderer = [], focused = [];
    const registration = manager.records.get('a').registration;
    const bounds = presenter.bounds, visible = presenter.visible, present = registration.present;
    let blocked = false;
    const pause = async point => {
      if (stage !== point || blocked) return;
      blocked = true;
      entered.resolve();
      await release.promise;
    };
    presenter.bounds = async (id, value) => { await bounds(id, value); await pause('bounds'); };
    presenter.visible = async (id, value) => {
      native.push([id, value]);
      await visible(id, value);
      if (value) await pause('native show');
    };
    registration.present = async active => {
      renderer.push(active);
      const acknowledged=await present(active);
      if (active) await pause('renderer acknowledgement');
      return acknowledged;
    };
    presenter.focus = async id => { assert.equal(windows.get(id).visible, true); focused.push(id); };
    presenter.focusState = async () => ({ id: focused.at(-1) || null });
    const initial = { x: 10, y: 20, width: 800, height: 600 };
    const final = { ...initial, width: 1000, height: 700 };
    const showing = manager.setPresentation('a', initial, { focus: true });
    await entered.promise;
    const resizing = [
      manager.setPresentation('a', { ...initial, width: 900 }),
      manager.setPresentation('a', final)
    ];
    release.resolve();
    await Promise.all([showing, ...resizing]);
    assert.deepEqual(native, [['a', true]], 'Same-account bounds must not hide or show either account again');
    assert.deepEqual(renderer, [true], 'The first Electron show is acknowledged exactly once');
    assert.deepEqual(focused, ['a'], 'The first focus request survives later resize-only requests');
    assert.deepEqual(windows.get('a').bounds, final);
    assert.equal(windows.get('b').visible, false);
  });
}

test('settled same-account resizes only change bounds and retain a later explicit focus request', async t => {
  const { manager, presenter, windows } = setup(t);
  await manager.ensureStarted('a');
  const initial = { x: 0, y: 0, width: 800, height: 600 };
  await manager.setPresentation('a', initial);
  const native = [], renderer = [], focused = [];
  const visible = presenter.visible, registration = manager.records.get('a').registration, present = registration.present;
  presenter.visible = async (id, value) => { native.push(value); await visible(id, value); };
  registration.present = active => { renderer.push(active); return present(active); };
  presenter.focus = async id => { focused.push(id); };
  const final = { ...initial, width: 1100 };
  await Promise.all([
    manager.setPresentation('a', { ...initial, width: 900 }),
    manager.setPresentation('a', { ...initial, width: 1000 }, { focus: true }),
    manager.setPresentation('a', final)
  ]);
  assert.deepEqual(native, []);
  assert.deepEqual(renderer, []);
  assert.deepEqual(focused, ['a']);
  assert.deepEqual(windows.get('a').bounds, final);
});

for (const barrier of [null, 'b']) {
  test(`a queued ${barrier === null ? 'explicit hide' : 'account switch'} remains a barrier before the same account resumes`, async t => {
    const { manager, presenter, windows } = setup(t);
    await Promise.all([manager.ensureStarted('a'), manager.ensureStarted('b')]);
    const entered = gate(), release = gate(), renderer = [], native = [], focused = [];
    const registration = manager.records.get('a').registration, present = registration.present, visible = presenter.visible;
    let blocked = false;
    registration.present = async active => {
      renderer.push(active);
      const acknowledged=await present(active);
      if (active && !blocked) { blocked = true; entered.resolve(); await release.promise; }
      return acknowledged;
    };
    presenter.visible = async (id, value) => { native.push([id, value]); await visible(id, value); };
    presenter.focus = async id => { focused.push(id); };
    const bounds = { x: 0, y: 0, width: 800, height: 600 };
    const showing = manager.setPresentation('a', bounds, { focus: true });
    await entered.promise;
    const hiding = manager.setPresentation(barrier, bounds);
    const resuming = manager.setPresentation('a', { ...bounds, width: 900 });
    release.resolve();
    await Promise.all([showing, hiding, resuming]);
    assert.deepEqual(renderer, [true, false, true], 'The completed show must be hidden before resuming across a barrier');
    assert.deepEqual(native, [['a', true], ['a', false], ['a', true]]);
    assert.deepEqual(focused, [], 'Focus from before the barrier must not be replayed');
    assert.equal(windows.get('a').visible, true);
    assert.equal(windows.get('b').visible, false);
  });
}

for (const target of [null, 'b']) {
  test(`${target === null ? 'explicit hide' : 'account switch'} isolates a visible client while its graceful shutdown is pending`, { timeout: 10000 }, async t => {
    const { manager, presenter, directory, windows, runtime } = setup(t);
    // A real child receives shutdown but keeps its window/process alive until
    // the test releases it, as Electron can while saving state during quit.
    runtime.args = ['-e', `
      const fs = require('node:fs'), path = require('node:path');
      const { WebSocket } = require(${JSON.stringify(require.resolve('ws'))});
      const profile = process.env.FLYME_SIGNAL_DATA_DIR;
      const ws = new WebSocket(process.env.FLYME_SIGNAL_URL, { headers: { Authorization: 'Bearer ' + process.env.FLYME_SIGNAL_TOKEN } });
      ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', version: 2, pid: process.pid, handle: String(process.pid) })));
      ws.on('message', raw => {
        const frame = JSON.parse(raw.toString());
        if (frame.type === 'presentation') ws.send(JSON.stringify({ type: 'presented', id: frame.id, active: frame.active, ok: true }));
        if (frame.type === 'event' && frame.name === 'shutdown') {
          if (process.env.FLYME_SIGNAL_ACCOUNT_ID !== 'a') return ws.close();
          fs.writeFileSync(path.join(profile, 'shutdown-received'), 'true');
          const timer = setInterval(() => {
            if (!fs.existsSync(path.join(profile, 'shutdown-release'))) return;
            clearInterval(timer);
            ws.close();
          }, 10);
        }
      });
      ws.on('close', () => process.exit(0));
    `];
    await Promise.all([manager.ensureStarted('a'), manager.ensureStarted('b')]);
    const bounds = { x: 0, y: 0, width: 800, height: 600 };
    await manager.setPresentation('a', bounds);
    const record = manager.records.get('a');
    const profile = signalProfileDirectory(directory, 'a');
    manager.shutdownTimeout = 6000;
    const stopping = manager.stop('a');
    await eventually(() => fs.existsSync(path.join(profile, 'shutdown-received')));
    assert.equal(record.stopping, true);
    assert.equal(record.exited, false);
    const visible = presenter.visible;
    let safeToShowTarget = true, completed = false;
    presenter.visible = async (id, active) => {
      if (id === 'b' && active) safeToShowTarget = record.exited || !windows.get('a')?.visible;
      return visible(id, active);
    };
    const changing = manager.setPresentation(target, bounds).then(() => { completed = true; });
    try {
      await eventually(() => completed);
      assert.equal(record.exited, false, 'Navigation must finish before the saving client exits');
      assert.equal(windows.get('a').visible, false, 'The closing account still has a window but cannot display it');
      assert.equal(windows.get('b').visible, target === 'b');
      fs.writeFileSync(path.join(profile, 'shutdown-release'), 'true');
      await Promise.all([stopping, changing]);
      assert.equal(record.exited, true);
      assert.equal(safeToShowTarget, true);
      assert.equal(windows.has('a'), false, 'Stop must reach detach without waiting on its own presentation queue');
      assert.equal(windows.get('b').visible, target === 'b');
    } finally {
      fs.writeFileSync(path.join(profile, 'shutdown-release'), 'true');
      await Promise.all([stopping, changing]);
    }
  });
}

test('late renderer show acknowledgement cannot overtake a newer hide or focus the old account', async t => {
  const { manager, presenter, windows } = setup(t);
  await manager.ensureStarted('a');
  const registration = manager.records.get('a').registration;
  assert.equal(typeof registration.present, 'function');
  const entered = gate(), release = gate(), events = [];
  const present = registration.present;
  registration.present = async active => {
    events.push(['request', active]);
    const acknowledged=await present(active);
    if (active) { entered.resolve(); await release.promise; }
    events.push(['ack', active]);
    return acknowledged;
  };
  let focused = false;
  presenter.focus = async () => { focused = true; };
  const showing = manager.setPresentation('a', { x: 0, y: 0, width: 800, height: 600 }, { focus: true });
  await entered.promise;
  let hidden = false;
  const hiding = manager.setPresentation(null).then(() => { hidden = true; });
  try {
    await eventually(() => hidden);
    assert.equal(windows.get('a').visible, false);
    assert.equal(focused, false);
  } finally { release.resolve(); }
  await Promise.all([showing, hiding]);
  assert.equal(windows.get('a').visible, false);
  assert.equal(focused, false);
  assert.deepEqual(events.filter(([kind]) => kind === 'request'), [['request',true],['request',false]]);
  assert.ok(events.some(([kind, active]) => kind === 'ack' && active));
});

test('a stalled cold attach leaves another Signal account and web navigation usable', async t => {
  const entered = gate(), release = gate();
  let pauseAttach = false;
  const { manager, windows } = setup(t, { beforeAttach: async () => {
    if (pauseAttach) { entered.resolve(); await release.promise; }
  } });
  await manager.ensureStarted('a');
  await manager.setPresentation('a', { x: 0, y: 0, width: 800, height: 600 });
  await manager.setPresentation(null);
  assert.equal(windows.get('a').visible, false);
  pauseAttach = true;
  const opening = manager.ensureStarted('b');
  try {
    await entered.promise;
    let hidden = false;
    const navigation = manager.setPresentation(null).then(() => { hidden = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(hidden, true);
    await navigation;
    let displayed = false;
    const other = manager.setPresentation('a', { x: 0, y: 0, width: 800, height: 600 }).then(() => { displayed = true; });
    await eventually(() => displayed);
    await other;
    assert.equal(windows.get('a').visible, true);
  } finally { release.resolve(); await opening; }
  assert.equal(windows.get('b').visible, false);
  assert.equal(windows.get('a').visible, true);
});

test('a failed native show is hidden before web navigation is released', async t => {
  const { manager, windows, presenter } = setup(t);
  const visible = presenter.visible;
  const entered = gate(), release = gate();
  await manager.ensureStarted('a');
  presenter.visible = async (id, show) => {
    if (!show) { entered.resolve(); await release.promise; }
    await visible(id, show);
    if (show) throw new Error('fixture show acknowledgement lost');
  };
  await assert.rejects(manager.setPresentation('a', { x: 0, y: 0, width: 800, height: 600 }), /acknowledgement lost/);
  assert.equal(windows.get('a').visible, true);
  let finished = false;
  const navigation = manager.setPresentation(null).then(() => { finished = true; });
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(finished, false);
    await entered.promise;
  } finally { release.resolve(); await navigation; }
  assert.equal(windows.get('a').visible, false);
});

test('a stalled presentation yields to newer tabs and background unread changes before recovery', {timeout:12000}, async t => {
  const {manager,presenter,windows,directory}=setup(t,{args:['--stall-presentation=a']});
  await Promise.all(['a','b','c'].map(id=>manager.ensureStarted(id)));
  const pid=manager.snapshot('a').pid,focused=[];
  const bounds={x:0,y:0,width:800,height:600};
  const visible=presenter.visible;
  presenter.visible=async(id,active)=>{
    if(active && id!=='a')assert.equal(windows.get('a').visible,false,'A must be isolated before another tab opens');
    return visible(id,active);
  };
  presenter.focus=async id=>{assert.equal(windows.get(id).visible,true);focused.push(id);return {focused:true};};
  const showing=manager.setPresentation('a',bounds,{focus:true});
  await eventually(()=>fs.existsSync(path.join(signalProfileDirectory(directory,'a'),'fixture-stalled-show.json')));
  const b=manager.setPresentation('b',bounds,{focus:true});
  const c=manager.setPresentation('c',bounds,{focus:true});
  await Promise.all([showing,b,c]);
  assert.deepEqual(focused,['c']);
  await eventually(()=>manager.snapshot('a').unread===7);
  assert.equal(manager.snapshot('a').pid,pid);
  assert.equal(manager.snapshot('a').displaySlow,false);
  manager.configure('a'); // The fixture releases A's late reply and stale click.
  await eventually(()=>manager.snapshot('a').unread===8);
  assert.equal(manager.presentation,'c');
  assert.deepEqual(focused,['c']);
  assert.equal(windows.get('a').visible,false);
  assert.equal(windows.get('c').visible,true);
  await manager.setPresentation('a',bounds,{focus:true});
  assert.equal(manager.snapshot('a').pid,pid);
  assert.equal(windows.get('a').visible,true);
  assert.equal(windows.get('c').visible,false);
  assert.equal(focused.at(-1),'a');
});

test('a delayed selected client shows the five-second notice and recovers without a process restart', {timeout:14000}, async t=>{
  const {manager,directory}=setup(t,{args:['--stall-presentation=a']});
  const {pid}=await manager.ensureStarted('a');
  const shown=manager.setPresentation('a',{x:0,y:0,width:800,height:600});
  await eventually(()=>fs.existsSync(path.join(signalProfileDirectory(directory,'a'),'fixture-stalled-show.json')));
  try {
    await new Promise(resolve=>setTimeout(resolve,5100));
    const state=manager.snapshot('a');
    assert.equal(state.displaySlow,true);
    assert.equal(state.status,'ready');assert.equal(state.pid,pid);
  } finally { manager.configure('a');await shown; }
  assert.equal(manager.snapshot('a').displaySlow,false);
  assert.equal(manager.snapshot('a').pid,pid);
  assert.equal(manager.snapshot('a').error,'');
});

test('an exited child with a destroyed HWND does not turn presentation cleanup into a global failure', async t => {
  const { manager, presenter } = setup(t, { args: ['--exit-presentation=a'] });
  await Promise.all([manager.ensureStarted('a'), manager.ensureStarted('b')]);
  const a = manager.records.get('a'), visible = presenter.visible;
  presenter.visible = async (id, value) => {
    if (id === 'a' && !value) { await a.exit; throw new Error('Window PID mismatch or window has closed'); }
    return visible(id, value);
  };
  await assert.rejects(manager.setPresentation('a', { x: 0, y: 0, width: 800, height: 600 }), /关闭|断开/);
  assert.equal(manager.presenterError, undefined);
  assert.equal(manager.snapshot('b').status, 'ready');
  await manager.setPresentation('b', { x: 0, y: 0, width: 800, height: 600 });
});

test('a failed presenter releases web navigation after every owned Signal process exits', async t => {
  const { manager, presenter } = setup(t);
  let failPresenter;
  manager.createPresenter = fail => { failPresenter = fail; return presenter; };
  await manager.ensureStarted('a');
  await manager.setPresentation('a', { x: 0, y: 0, width: 600, height: 400 });
  const record = manager.records.get('a'), notify = record.registration.notify;
  const shutdown = gate();
  record.registration.notify = (name, value) => {
    if (name === 'shutdown') { shutdown.resolve(); return; }
    return notify(name, value);
  };
  failPresenter(new Error('native presenter transport failed'));
  await shutdown.promise;
  const hidden = manager.setPresentation(null).then(() => assert.equal(record.exited, true));
  try {
    assert.equal(record.exited, false);
    notify('shutdown');
    await hidden;
    await record.stopTask;
    assert.deepEqual(manager.openAccountIds(), []);
    await manager.setPresentation(null);
    await assert.rejects(manager.ensureStarted('a'), /native presenter transport failed/);
  } finally { await record.stopTask; }
});

test('explicit Signal restart retires a failed presenter once and isolates delayed errors from the old helper', async t => {
  const { manager, presenter } = setup(t), callbacks = [], retired = [];
  manager.createPresenter = fail => {
    callbacks.push(fail);
    return { ...presenter, async retireAfterClientsExit() {
      assert.deepEqual(manager.openAccountIds(), []);
      retired.push(this);
      await presenter.close();
    } };
  };
  await Promise.all([manager.ensureStarted('a'), manager.ensureStarted('b')]);
  callbacks[0](new Error('Signal 窗口操作超时：attach'));
  await Promise.all([manager.recoverPresenter(), manager.recoverPresenter()]);
  assert.equal(retired.length, 1);
  await manager.ensureStarted('a');
  assert.equal(callbacks.length, 2);
  callbacks[0](new Error('late failure from the retired helper'));
  await manager.setPresentation('a', { x: 0, y: 0, width: 600, height: 400 });
  assert.equal(manager.snapshot('a').status, 'ready');
  assert.deepEqual(manager.openAccountIds(), ['a']);
});

test('a child authenticated before an attach failure is allowed to flush and exit normally', async t => {
  const { manager, presenter, directory } = setup(t);
  const error = new Error('Signal 窗口操作超时：attach');
  manager.createPresenter = fail => ({...presenter, async attach() { fail(error); throw error; }});
  await assert.rejects(manager.ensureStarted('a'), /attach/);
  assert.equal(manager.snapshot('a').open, false);
  const graceful = path.join(signalProfileDirectory(directory, 'a'), 'fixture-graceful-shutdown.json');
  assert.equal(JSON.parse(fs.readFileSync(graceful)), true);
});

test('a cold helper completes its startup probe once and can close before or during its first attach', {timeout:40000}, async t => {
  const dir = fs.mkdtempSync(path.join(__dirname, '../output/signal-window-cold-'));
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}));
  const script = path.join(dir, 'helper.cjs');
  fs.writeFileSync(script, `
    setTimeout(() => require('node:readline').createInterface({input:process.stdin}).on('line', line => {
      const {action,requestId,requireIsolatedAttach} = JSON.parse(line);
      require('node:fs').appendFileSync(__filename+'.actions', action+'\\n');
      const result = action === 'focus-state' ? (requireIsolatedAttach ? {id:null,parallelAttach:true} : {id:null}) : action === 'close' ? {closed:true} : {attached:true,isolated:true,parked:true,visible:false};
      console.log(JSON.stringify({requestId,ok:true,result}));
      if (action === 'close') process.stdin.destroy();
    }), 5500);
  `);
  for (const mode of ['attach', 'close-during-attach', 'close-first']) {
    const host = new SignalWindowHost({executable:process.execPath, parent:{handle:script,pid:process.pid}});
    try {
      let expected;
      if (mode === 'close-first') {
        await host.close();
        expected = ['close'];
      } else if (mode === 'close-during-attach') {
        const attaching = host.attach('a',{pid:123,handle:'1001'});
        const rejected = assert.rejects(attaching, /关闭/);
        await Promise.all([rejected, host.close()]);
        expected = ['focus-state','close'];
      } else {
        assert.deepEqual(await host.attach('a',{pid:123,handle:'1001'}), {attached:true,isolated:true,parked:true,visible:false});
        await host.attach('b',{pid:124,handle:'1002'});
        await host.close();
        expected = ['focus-state','attach','attach','close'];
      }
      assert.deepEqual(fs.readFileSync(script+'.actions','utf8').trim().split('\n'), expected);
      fs.unlinkSync(script+'.actions');
    } finally { if (!host.exitResult) host.child.kill(); await host.exit; }
  }
});

test('a hung or crashed window helper can be retired once all client processes are gone', {timeout:30000}, async t => {
  const dir = fs.mkdtempSync(path.join(__dirname, '../output/signal-window-recovery-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for (const [mode,failure] of [['hung',/超时.*focus-state/], ['crashed',/已退出|EPIPE/], ['startup-hung',/组件启动超时/], ['legacy',/不支持独立嵌入/]]) {
    const script = path.join(dir, mode+'.cjs');
    fs.writeFileSync(script, mode==='hung'||mode==='legacy' ? `
      require('node:readline').createInterface({input:process.stdin}).on('line', line => {
        const frame=JSON.parse(line);
        if(frame.requireIsolatedAttach)console.log(JSON.stringify({requestId:frame.requestId,ok:true,result:${mode==='legacy' ? '{id:null}' : '{id:null,parallelAttach:true}'}}));
        if(frame.action==='attach')require('node:fs').writeFileSync(__filename+'.attaching','1');
        if(frame.action==='close'&&${mode==='legacy'})process.exit(0);
      });
    ` : mode==='crashed' ? "process.exit(17);" : "process.stdin.resume();");
    const host = new SignalWindowHost({ executable:process.execPath, parent:{handle:script,pid:process.pid}, startupTimeout:mode==='startup-hung'?300:10000 });
    try {
      const failed = assert.rejects(host.attach('a',{pid:123,handle:'1001'}),failure);
      if (mode === 'hung') {
        await eventually(() => fs.existsSync(script+'.attaching'));
        await assert.rejects(host.focusState(),failure);
      }
      await failed;
      await host.retireAfterClientsExit();
      assert.ok(host.exitResult);
    } finally {
      if (!host.exitResult) host.child.kill();
      await host.exit;
    }
  }
});

test('an exited client with no attach reply releases only its own request', {timeout:15000}, async t => {
  const dir = fs.mkdtempSync(path.join(__dirname, '../output/signal-window-attach-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const script = path.join(dir, 'helper.cjs');
  fs.writeFileSync(script, `
    let abandoned;
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const command = JSON.parse(line);
      if (command.action === 'attach' && command.id === 'a') { abandoned = command; return; }
      let result = { parked:true, isolated:true, visible:false };
      if (command.action === 'focus-state') result = command.requireIsolatedAttach ? { id:null, parallelAttach:true } : { id:null };
      if (command.action === 'discard-exited') result = { discarded:command.id === abandoned.id && command.pid === abandoned.pid && command.attachRequestId === abandoned.requestId };
      if (command.action === 'close') result = { closed:true };
      console.log(JSON.stringify({ requestId:command.requestId, ok:true, result }));
      if (command.action === 'close') process.stdin.destroy();
    });
  `);
  const host = new SignalWindowHost({executable:process.execPath, parent:{handle:script,pid:process.pid}});
  t.after(() => host.close());
  const pending = host.attach('a', {pid:123, handle:'1001'});
  const cancelled = assert.rejects(pending, /该账号的窗口嵌入结果/);
  assert.equal((await host.attach('b', {pid:124, handle:'1002'})).parked, true);
  await assert.rejects(host.joinAfterClientExit('a', pending), /该账号的窗口嵌入结果/);
  await cancelled;
  assert.deepEqual(await host.focusState(), {id:null});
});

test('closing and immediately reopening serializes process and cache ownership', async t => {
  const { manager, sessions } = setup(t);
  await manager.ensureStarted('a');
  const oldPid = manager.snapshot('a').pid, oldSession = sessions.get('a');
  const closing = manager.stop('a');
  const reopening = manager.ensureStarted('a');
  await Promise.all([closing, reopening]);
  assert.notEqual(manager.snapshot('a').pid, oldPid);
  assert.equal(oldSession.closed, 1);
  assert.equal(manager.snapshot('a').status, 'ready');
});

test('startup timeout terminates only its client and publishes an explicit failure', async t => {
  const { manager, sessions, runtime } = setup(t, { args: ['--no-hello'], startupTimeout: 200 });
  await assert.rejects(manager.ensureStarted('a'), /超时/);
  assert.equal(manager.snapshot('a').status, 'error');
  assert.equal(manager.snapshot('a').open, false);
  assert.equal(sessions.get('a').closed, 1);
  runtime.args = [fixture];
  manager.startupTimeout = 5000;
  await manager.ensureStarted('a');
  assert.equal(manager.snapshot('a').status, 'ready');
});

test('stop during launch prevents late ready and profile traversal is impossible', async t => {
  const { manager, directory } = setup(t, { args: ['--no-hello'] });
  const start = manager.ensureStarted('../outside');
  const rejected = assert.rejects(start, /关闭|取消/);
  await manager.stop('../outside');
  await rejected;
  assert.equal(manager.snapshot('../outside').open, false);
  const relative = path.relative(path.join(directory, 'signal'), signalProfileDirectory(directory, '../outside'));
  assert.match(relative, /^[a-f0-9]{64}$/);
});

test('stop waits for a pending attachment and removes it before the same account reopens', async t => {
  const entered = gate(), release = gate();
  const { manager, windows, events } = setup(t, { beforeAttach: async () => { entered.resolve(); await release.promise; } });
  const start = manager.ensureStarted('a');
  const rejected = assert.rejects(start, /关闭/);
  await entered.promise;
  let stopped = false;
  const stop = manager.stop('a').then(() => { stopped = true; });
  await manager.records.get('a').exit;
  await new Promise(resolve => setImmediate(resolve));
  try { assert.equal(stopped, false); } finally { release.resolve(); }
  await Promise.all([stop, rejected]);
  assert.equal(windows.has('a'), false);
  assert.equal(events.some(event => event.id === 'a' && event.status === 'ready'), false);
  await manager.ensureStarted('a');
  assert.equal(manager.snapshot('a').status, 'ready');
});

test('kill error keeps a live process owned and stop can retry after failure', async t => {
  const { manager } = setup(t, { args: ['--no-hello'] });
  manager.shutdownTimeout = 40;
  const start = manager.ensureStarted('a').catch(error => error);
  const record = manager.records.get('a');
  await record.launchTask;
  if (!record.child.pid) await once(record.child, 'spawn');
  const actualKill = record.child.kill.bind(record.child);
  const actualExit = new Promise(resolve => record.child.once('exit', resolve));
  try {
    record.child.kill = () => { record.child.emit('error', Object.assign(new Error('fixture kill denied'), { code: 'EPERM' })); return false; };
    await assert.rejects(manager.stop('a'), /未退出/);
    assert.equal(manager.snapshot('a').open, true);
    assert.doesNotThrow(() => process.kill(record.child.pid, 0));
    await start;
  } finally { record.child.kill = actualKill; actualKill(); await actualExit; await manager.stop('a'); }
  assert.equal(manager.snapshot('a').open, false);
});

test('helper close failure does not skip bridge cleanup and shutdown remains retryable', async t => {
  const { manager, presenter } = setup(t);
  await manager.ensureStarted('a');
  const closeBridge = manager.bridge.close.bind(manager.bridge);
  let bridgeClosed = false, fail = true;
  manager.bridge.close = async () => { await closeBridge(); bridgeClosed = true; };
  presenter.close = async () => { if (fail) throw new Error('fixture helper close failed'); };
  try {
    await assert.rejects(manager.closeAll(), /关闭失败/);
    assert.equal(bridgeClosed, true);
  } finally { fail = false; await closeBridge(); }
  await manager.closeAll();
});

test('a superseded native visibility operation never reactivates or focuses the old account', async t => {
  const { manager, presenter } = setup(t);
  await manager.ensureStarted('a');
  const entered = gate(), release = gate(), notifications = [];
  const record = manager.records.get('a'), present = record.registration.present;
  record.registration.present = active => { notifications.push(active); return present(active); };
  const visible = presenter.visible;
  let focused = false;
  presenter.visible = async (id, value) => { if (value) { entered.resolve(); await release.promise; } await visible(id, value); };
  presenter.focus = async () => { focused = true; };
  const show = manager.setPresentation('a', { x: 0, y: 0, width: 400, height: 300 }, { focus: true });
  await entered.promise;
  const hide = manager.setPresentation(null);
  release.resolve();
  await Promise.all([show, hide]);
  assert.equal(focused, false);
  assert.equal(notifications.includes(true), false);
});

test('old-conversation outgoing requests are rejected before reaching translation', async t => {
  const { manager, sessions, directory } = setup(t, { args: ['--stale-outgoing'] });
  await manager.ensureStarted('a');
  const file = path.join(signalProfileDirectory(directory, 'a'), 'fixture-response.json');
  const deadline = Date.now() + 5000;
  while (!fs.existsSync(file) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  const response = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(response.error.message, 'Signal 当前聊天已变化');
  assert.equal(sessions.get('a').conversationId, 'B');
  assert.equal(sessions.get('a').requests || 0, 0);
});

test('children receive Windows runtime basics without parent credentials or Signal test flags', async t => {
  const { manager, directory } = setup(t);
  const names = ['FREE_TEST_SECRET', 'SIGNAL_ENABLE_HTTP'];
  const previous = names.map(name => process.env[name]);
  try {
    process.env.FREE_TEST_SECRET = 'test-only';
    process.env.SIGNAL_ENABLE_HTTP = 'test-only';
    await manager.ensureStarted('a');
  } finally {
    names.forEach((name, index) => { if (previous[index] === undefined) delete process.env[name]; else process.env[name] = previous[index]; });
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(signalProfileDirectory(directory, 'a'), 'fixture-environment.json'))), []);
});

test('managed clients select official production services regardless of the host development environment', async t => {
  const { manager, directory } = setup(t);
  const input = { NODE_ENV: 'development', NODE_CONFIG: '{"serverUrl":"https://staging.invalid"}', NODE_CONFIG_ENV: 'staging', NODE_CONFIG_DIR: 'fixture-config', SIGNAL_CI_CONFIG: 'fixture-config' };
  const previous = Object.fromEntries(Object.keys(input).map(name => [name, process.env[name]]));
  try {
    Object.assign(process.env, input);
    await manager.ensureStarted('production');
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
  const actual = JSON.parse(fs.readFileSync(path.join(signalProfileDirectory(directory, 'production'), 'fixture-service-environment.json')));
  assert.deepEqual(actual, { environment: 'production', overrides: [] });
});

test('cache clearing publishes the newest policy revision after an overlapping settings save', async t => {
  const { manager, sessions } = setup(t);
  await manager.ensureStarted('a');
  const entered = gate(), release = gate(), events = [];
  sessions.get('a').clearCache = async () => { entered.resolve(); await release.promise; };
  const record = manager.records.get('a'), notify = record.registration.notify;
  record.registration.notify = (name, value) => { events.push({ name, value }); return notify(name, value); };
  const clear = manager.clearCache();
  await entered.promise;
  manager.configure('a');
  release.resolve();
  await clear;
  assert.deepEqual(events.filter(event => event.name === 'configuration' || event.name === 'clear-translations'), [
    { name: 'configuration', value: { revision: 3 } },
    { name: 'clear-translations', value: { revision: 3 } }
  ]);
});

test('a failed cache clear keeps the child revision in sync and waits for other accounts before retry', async t => {
  const { manager, sessions } = setup(t);
  await Promise.all([manager.ensureStarted('a'), manager.ensureStarted('b')]);
  const entered = gate(), release = gate(), diskError = Object.assign(new Error('cache write failed'), { code: 'ENOSPC' });
  sessions.get('a').clearCache = async () => { throw diskError; };
  sessions.get('b').clearCache = async () => { entered.resolve(); await release.promise; };
  const updates = new Map();
  for (const [id, record] of manager.records) {
    const notify = record.registration.notify;
    record.registration.notify = (name, value) => {
      if (name === 'configuration' || name === 'clear-translations') updates.set(id, { name, revision: value.revision });
      return notify(name, value);
    };
  }
  const clear = manager.clearCache();
  const rejected = assert.rejects(clear, error => error === diskError);
  try {
    await entered.promise;
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(updates.get('a'), { name: 'configuration', revision: sessions.get('a').revision });
    assert.equal(manager.clearCache(), clear);
  } finally { release.resolve(); await rejected; }
  assert.deepEqual(updates.get('b'), { name: 'clear-translations', revision: sessions.get('b').revision });
  sessions.get('a').clearCache = async () => {};
  await manager.clearCache();
  assert.deepEqual(updates.get('a'), { name: 'clear-translations', revision: sessions.get('a').revision });
});

test('an authenticated child can translate after a cache error while its window is still attaching', async t => {
  const attaching = gate(), release = gate();
  const { manager, sessions, directory } = setup(t, {
    args: ['--translate-on-revision'], beforeAttach: () => { attaching.resolve(); return release.promise; }
  });
  const started = manager.ensureStarted('a');
  await attaching.promise;
  try {
    const session = sessions.get('a');
    session.clearCache = async () => { throw new Error('disk full'); };
    session.request = ({ revision }) => {
      assert.equal(revision, session.revision);
      return { text: 'translated' };
    };
    await assert.rejects(manager.clearCache(), /disk full/);
    const responseFile = path.join(signalProfileDirectory(directory, 'a'), 'fixture-response.json');
    await eventually(() => fs.existsSync(responseFile));
    const response = JSON.parse(fs.readFileSync(responseFile));
    assert.equal(response.id, 'after-clear');
    assert.deepEqual(response.result, { text: 'translated' });
  } finally { release.resolve(); await started; }
});

test('shutdown reaches the client before its socket is closed', async t => {
  const { manager, directory } = setup(t);
  await manager.ensureStarted('a');
  const record = manager.records.get('a');
  await manager.stop('a');
  assert.equal(JSON.parse(fs.readFileSync(path.join(signalProfileDirectory(directory, 'a'), 'fixture-graceful-shutdown.json'))), true);
  assert.equal((await record.exit).code, 0);
});

test('a cache flush failure is visible but does not permanently lock an exited account', async t => {
  const { manager, sessions } = setup(t);
  await manager.ensureStarted('a');
  sessions.get('a').close = async () => { throw new Error('fixture cache write failed'); };
  await assert.rejects(manager.stop('a'), /cache write failed/);
  assert.equal(manager.snapshot('a').open, false);
  assert.match(manager.snapshot('a').error, /cache write failed/);
  await manager.ensureStarted('a');
  assert.equal(manager.snapshot('a').status, 'ready');
});
