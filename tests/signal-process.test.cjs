'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const cp = require('node:child_process');
const { spawnSignalProcess } = require('../src/signal-process.cjs');

test('the UI thread never launches the child; helper pipes accept a request before PID delivery', async t => {
  const spy = t.mock.method(cp, 'spawn', () => assert.fail('spawn ran on the host thread'));
  const child = spawnSignalProcess(process.execPath, ['-e', 'process.stdin.pipe(process.stdout)'], {
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true
  });
  const spawned = once(child, 'spawn');
  const closed = once(child, 'close');
  let response = '';
  child.stdout.on('data', buffer => { response += buffer.toString(); });
  assert.equal(child.pid, undefined);
  child.stdin.end('early request\n');
  await spawned;
  assert.ok(child.pid > 0);
  assert.deepEqual(await closed, [0, null]);
  assert.equal(response, 'early request\n');
  assert.equal(spy.mock.callCount(), 0);
});

test('a stop requested before the Signal PID arrives uses the owned child handle', async () => {
  const child = spawnSignalProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {stdio:'ignore', windowsHide:true});
  const spawned = once(child, 'spawn');
  const closed = once(child, 'close');
  assert.ok(child.kill());
  await spawned;
  const [code, signal] = await closed;
  assert.ok(code !== 0 || signal);
  assert.equal(child.kill(), false);
});

test('a native launch failure returns its original error code and closes the transport', async () => {
  const child = spawnSignalProcess('flyme-missing-signal-executable-for-regression', [], {stdio:'ignore'});
  const error = once(child, 'error');
  const closed = new Promise(resolve => child.once('close', resolve));
  assert.equal((await error)[0].code, 'ENOENT');
  await closed;
  assert.equal(child.pid, undefined);
});
