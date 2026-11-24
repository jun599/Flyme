'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Store, PLATFORMS } = require('../src/core.cjs');

function fixture(t) {
  const directory = fs.mkdtempSync(path.resolve(__dirname, '../output/signal-store-'));
  const file = path.join(directory, 'state.json');
  const platforms = PLATFORMS.map(platform => platform.id === 'signal' ? { ...platform, kind: 'native', available: true, reason: '' } : { ...platform });
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return { file, platforms };
}

test('Signal remains unavailable in the default catalog even when another Store enables its runtime', t => {
  const f = fixture(t), enabled = new Store(f.file, String, { platforms: f.platforms });
  assert.equal(enabled.public().platforms.find(p => p.id === 'signal').available, true);
  assert.equal(PLATFORMS.find(p => p.id === 'signal').available, false);
  const defaults = new Store(f.file + '-default');
  assert.throws(() => defaults.saveAccount({ platform: 'signal', name: 'Unavailable' }), /暂不可用/);
});

test('native Signal accounts persist without a web URL and retain identity when the runtime disappears', t => {
  const f = fixture(t);
  const store = new Store(f.file, String, { platforms: f.platforms });
  store.saveAccount({ platform: 'signal', name: 'Signal A' });
  const before = store.state.accounts[0];
  assert.equal(before.url, '');
  const reopened = new Store(f.file, String, { platforms: f.platforms });
  assert.equal(reopened.state.accounts[0].id, before.id);
  assert.equal(reopened.state.accounts[0].url, '');
  const missingRuntime = new Store(f.file);
  assert.equal(missingRuntime.state.accounts[0].id, before.id);
  assert.throws(() => missingRuntime.mutate('openAccount', { id: before.id }), /暂不可用/);
});

test('native Signal refuses unsupported web URL and enabled account proxy without changing state', t => {
  const f = fixture(t), store = new Store(f.file, String, { platforms: f.platforms });
  const before = structuredClone(store.state);
  assert.throws(() => store.saveAccount({ platform: 'signal', url: 'https://example.com' }), /原生|网址/);
  assert.throws(() => store.saveAccount({ platform: 'signal', proxy: { enabled: true, server: 'http://127.0.0.1:8080' } }), /代理/);
  assert.deepEqual(store.state, before);
});
