'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {SignalUpdate} = require('../src/signal-update.cjs');

function fixture() {
  const events = [], staged = { version:'8.36.0', candidate:{} };
  const components = {
    async stage() { return staged; },
    async activate(item) { assert.equal(item, staged); events.push('activate'); },
    async discard(item) { assert.equal(item, staged); events.push('discard'); }
  };
  const clients = {
    async pauseForUpdate(options) { assert.equal(options.component,true); events.push('pause'); },
    async resumeAfterUpdate(enabled, options) { events.push(options.verifyLinked ? 'open and check' : 'open'); }
  };
  const update = new SignalUpdate({components, clients, version:'8.35.0', stillEnabled:()=>true,
    installRuntime(candidate) { assert.equal(candidate,staged.candidate); events.push('install'); },
    restoreSelection:async()=>events.push('restore'), onState() {}});
  return { events,components,clients,update };
}

test('double-clicks share a Signal update and profiles reopen only after the switch', async () => {
  const {update,events} = fixture();
  const first = update.run();
  assert.equal(update.run(),first);
  assert.equal((await first).version,'8.36.0');
  assert.deepEqual(events,['pause','activate','install','open and check','restore','discard']);
});
test('current version leaves all clients running', async () => {
  const {update,events,components} = fixture();
  components.stage = async()=>null;
  assert.equal((await update.run()).phase,'current');
  assert.deepEqual(events,[]);
});
test('failure to drain a client preserves old selection and resumes eligible old clients', async () => {
  const {update,clients,events} = fixture();
  clients.pauseForUpdate = async()=>{ throw Error('account busy'); };
  await assert.rejects(update.run(),/account busy/);
  assert.equal(update.snapshot().version,'8.35.0');
  assert.deepEqual(events,['open','restore','discard']);
});
test('failed reopen after installation reports the selected new version without downgrading profiles', async () => {
  const {update,clients,events} = fixture();
  clients.resumeAfterUpdate = async()=>{ throw Error('login not confirmed'); };
  await assert.rejects(update.run(),/已安装 Signal 8\.36\.0。login not confirmed/);
  assert.equal(update.snapshot().phase,'error');
  assert.deepEqual(events,['pause','activate','install','discard']);
});
