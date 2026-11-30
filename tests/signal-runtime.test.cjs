'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { readSignalRuntime, UPSTREAM_VERSION, UPSTREAM_COMMIT } = require('../src/signal-runtime.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.resolve(__dirname, '../output/signal-runtime-'));
  const appDirectory = path.join(root, 'source'), executable = path.join(root, 'electron/electron.exe'), windowHost = path.join(root, 'window/SignalWindowHost.exe');
  const artifacts = {};
  const write = (file, contents) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, contents); };
  for (const name of ['bundles/main.js', 'bundles/preload/main.js', 'bundles/preload/wrapper.js']) {
    write(path.join(appDirectory, name), name);
    artifacts[name] = createHash('sha256').update(name).digest('hex');
  }
  write(path.join(appDirectory, 'package.json'), JSON.stringify({ version: '8.35.0', main: 'bundles/main.js' }));
  write(executable, 'fixture executable'); write(windowHost, 'fixture helper');
  const manifest = { schema: 1, protocol: 2, upstreamVersion: '8.35.0', upstreamCommit: 'cb584b71326470abb8865bee5dd8c1b4631cbf9c', executable, appDirectory, windowHost, artifacts };
  const file = path.join(root, 'runtime/signal/runtime.json');
  const save = () => write(file, JSON.stringify(manifest));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, manifest, file, save, write };
}

test('a missing build record keeps Signal unavailable without touching other files', t => {
  const f = fixture(t);
  assert.deepEqual(readSignalRuntime(f.root), { available: false, reason: 'Signal 子客户端尚未完成构建验证' });
});

test('a pinned build record resolves only the validated source runtime and helper', t => {
  const f = fixture(t); f.save();
  const result = readSignalRuntime(f.root);
  assert.equal(result.available, true);
  assert.deepEqual(result.runtime.args, [f.manifest.appDirectory]);
  assert.equal(result.runtime.executable, f.manifest.executable);
  assert.equal(result.runtime.windowHost, f.manifest.windowHost);
});

test('both validated v2 and v3 build records are available while unknown or coerced protocols remain rejected', t => {
  const f=fixture(t);
  for(const protocol of [2,3]){
    f.manifest.protocol=protocol;f.save();
    assert.equal(readSignalRuntime(f.root).available,true,'protocol '+protocol);
  }
  for(const protocol of [1,4,'2','3',null]){
    f.manifest.protocol=protocol;f.save();
    const result=readSignalRuntime(f.root);
    assert.equal(result.available,false);assert.match(result.reason,/协议/);
  }
});

test('changed bundles, unsupported protocols and a fixed app bootstrap remain unavailable', t => {
  const f = fixture(t); f.save();
  f.write(path.join(f.manifest.appDirectory, 'bundles/main.js'), 'changed');
  assert.match(readSignalRuntime(f.root).reason, /构建文件已变化/);
  f.write(path.join(f.manifest.appDirectory, 'bundles/main.js'), 'bundles/main.js');
  f.manifest.protocol = 1; f.save();
  assert.match(readSignalRuntime(f.root).reason, /协议/);
  f.manifest.protocol = 2; f.save();
  f.write(path.join(path.dirname(f.manifest.executable), 'resources/app/index.cjs'), 'fixed app');
  assert.match(readSignalRuntime(f.root).reason, /固定应用入口/);
});

test('a malformed or foreign source record reports a concrete startup reason', t => {
  const f = fixture(t); f.save();
  f.write(f.file, '{broken');
  assert.match(readSignalRuntime(f.root).reason, /运行时记录/);
  f.manifest.appDirectory = '..'; f.save();
  assert.match(readSignalRuntime(f.root).reason, /绝对路径/);
  f.manifest.appDirectory = path.join(f.root, 'source');
  f.manifest.upstreamCommit = '0'.repeat(40); f.save();
  assert.match(readSignalRuntime(f.root).reason, /固定源码版本/);
});

function installedClient(f, root = f.root) {
  const directory = path.join(root, 'resources/signal');
  const manifest = {
    schema: 2, protocol: 3, upstreamVersion: UPSTREAM_VERSION,
    upstreamCommit: UPSTREAM_COMMIT, artifacts: {}
  };
  for (const name of ['client/Signal.exe', 'client/resources/app.asar', 'SignalWindowHost.exe']) {
    f.write(path.join(directory, name), name);
    manifest.artifacts[name] = createHash('sha256').update(name).digest('hex');
  }
  const record = path.join(directory, 'runtime.json');
  f.write(record, JSON.stringify(manifest));
  return { directory, record };
}

test('discovering an installed Signal runtime reads no payload bytes until first use', t => {
  const f = fixture(t);
  const { directory } = installedClient(f);
  const open = fs.openSync;
  const files = [];
  t.mock.method(fs, 'openSync', function(filename, ...args) {
    if (typeof filename === 'string' && filename.startsWith(directory)) files.push(filename);
    return open.call(this, filename, ...args);
  });
  const candidate = require('../src/signal-runtime.cjs').locateSignalRuntime(f.root);
  assert.equal(candidate.available, true);
  assert.ok(files.every(file => path.basename(file) === 'runtime.json'));
  f.write(path.join(directory, 'client/resources/app.asar'), 'tampered after discovery');
  assert.throws(() => candidate.getRuntime(), /构建文件已变化/);
});

test('安装版 Signal 随安装目录移动，使用内置入口，运行前验证压缩包和窗口组件', t => {
  const f = fixture(t);
  installedClient(f);
  const moved = path.join(f.root, 'moved');
  fs.mkdirSync(moved);
  fs.renameSync(path.join(f.root, 'resources'), path.join(moved, 'resources'));
  const directory = path.join(moved, 'resources/signal');
  const result = readSignalRuntime(moved);
  assert.equal(result.available, true, result.reason);
  assert.equal(result.runtime.executable, path.join(directory, 'client/Signal.exe'));
  assert.equal(result.runtime.cwd, path.join(directory, 'client'));
  assert.deepEqual(result.runtime.args, []);
  assert.equal(result.runtime.windowHost, path.join(directory, 'SignalWindowHost.exe'));
  f.write(path.join(directory, 'client/resources/app.asar'), 'tampered');
  assert.match(readSignalRuntime(moved).reason, /构建文件已变化/);
});

test('安装版不接受开发记录或缺失的内置入口', t => {
  const f = fixture(t);
  f.save();
  const { record } = installedClient(f);
  f.write(record, JSON.stringify(f.manifest));
  assert.equal(readSignalRuntime(f.root).available, false);
  fs.unlinkSync(record);
  assert.equal(readSignalRuntime(f.root).available, false);
});
