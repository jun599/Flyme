'use strict';

// Electron's virtual filesystem treats .asar as a directory. The runtime
// manifest hashes the physical archive compiled into the distribution.
const fs = process.versions.electron ? require('original-fs') : require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const UPSTREAM_VERSION = '8.36.0';
const UPSTREAM_COMMIT = '9825e3d4dd695eb1231f84f3598fdd4ee75416f7';
// The earlier pinned source checkout is used to exercise real component upgrades.
const sourceCommits = new Map([
  ['8.35.0', 'cb584b71326470abb8865bee5dd8c1b4631cbf9c'],
  [UPSTREAM_VERSION, UPSTREAM_COMMIT]
]);
const BUNDLES = ['bundles/main.js', 'bundles/preload/main.js', 'bundles/preload/wrapper.js'];
const INSTALLED_FILES = ['client/Signal.exe', 'client/resources/app.asar', 'SignalWindowHost.exe'];

function hashFile(filename) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  const fd = fs.openSync(filename, 'r');
  try {
    let size;
    while ((size = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, size));
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}

function runtimeCandidate(runtime, directory, names, artifacts) {
  const files = names.map(name => {
    const expected = artifacts?.[name];
    if (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected)) throw new Error('Signal 运行时记录缺少构建文件校验');
    return { name, filename: file(path.join(directory, name)), expected };
  });
  let verified = false;
  return { available: true, reason: '', version: runtime.version, async verify() {
    if (!verified) {
      for (const { name, filename, expected } of files) {
        const hash = createHash('sha256');
        for await (const chunk of fs.createReadStream(filename)) hash.update(chunk);
        if (hash.digest('hex') !== expected) throw new Error('Signal 构建文件已变化，请重新构建并验证：' + name);
      }
      verified = true;
    }
    return runtime;
  }, getRuntime() {
    if (!verified) {
      for (const { name, filename, expected } of files) {
        if (hashFile(filename) !== expected) throw new Error('Signal 构建文件已变化，请重新构建并验证：' + name);
      }
      verified = true;
    }
    return runtime;
  } };
}

function installedCandidate(directory, manifest, version, commit) {
  if (manifest?.schema !== 2 || manifest.protocol !== 3) throw new Error('Signal 运行时协议不受支持');
  if (manifest.upstreamVersion !== version || manifest.upstreamCommit !== commit) throw new Error('Signal 固定源码版本不匹配');
  const cwd = path.join(directory, 'client');
  return runtimeCandidate({ executable: path.join(cwd, 'Signal.exe'), args: [], cwd, windowHost: path.join(directory, 'SignalWindowHost.exe'), version, commit }, directory, INSTALLED_FILES, manifest.artifacts);
}

// The expected identity of an independent component comes from its update
// feed, not from the executable or the manifest inside the downloaded zip.
function locateInstalledSignalRuntime(directory, { version, commit }) {
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'runtime.json'), 'utf8'));
  return installedCandidate(directory, manifest, version, commit);
}

function absolute(value, label) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw new Error(label + '必须为绝对路径');
  return path.resolve(value);
}

function file(value) {
  if (!fs.statSync(value).isFile()) throw new Error('缺少运行文件：' + path.basename(value));
  return value;
}

// Discovery checks the manifest and file metadata. getRuntime verifies the
// payload before the first launch, so opening the workbench does not hash it.
function locateSignalRuntime(root, manifestFile) {
  const directory = path.join(root, 'resources/signal');
  const installedManifest = path.join(directory, 'runtime.json');
  manifestFile ??= fs.existsSync(directory) || fs.existsSync(path.join(root, 'Free-Rebuild.exe'))
    ? installedManifest : path.join(root, 'runtime/signal/runtime.json');
  const installed = path.resolve(manifestFile) === path.resolve(installedManifest);
  let raw;
  try { raw = fs.readFileSync(manifestFile, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return { available: false, reason: installed ? '缺少安装包内的 Signal 运行时记录' : 'Signal 子客户端尚未完成构建验证' };
    return { available: false, reason: 'Signal 运行时记录无法读取：' + error.code };
  }
  try {
    let manifest;
    try { manifest = JSON.parse(raw); } catch { throw new Error('Signal 运行时记录格式损坏'); }
    if (installed) return installedCandidate(directory, manifest, UPSTREAM_VERSION, UPSTREAM_COMMIT);
    const supported = manifest?.schema === 1 && [2, 3].includes(manifest.protocol);
    if (!supported) throw new Error('Signal 运行时协议不受支持');
    const version = manifest.upstreamVersion, commit = sourceCommits.get(version);
    if (!commit || manifest.upstreamCommit !== commit) throw new Error('Signal 固定源码版本不匹配');
    const appDirectory = absolute(manifest.appDirectory, 'Signal 源码目录');
    const executable = file(absolute(manifest.executable, 'Signal Electron 路径'));
    const windowHost = file(absolute(manifest.windowHost, 'Signal 窗口组件路径'));
    const resources = path.join(path.dirname(executable), 'resources');
    if (fs.existsSync(path.join(resources, 'app')) || fs.existsSync(path.join(resources, 'app.asar'))) throw new Error('Signal Electron 含固定应用入口，不能运行此源码客户端');
    const source = JSON.parse(fs.readFileSync(path.join(appDirectory, 'package.json'), 'utf8'));
    if (source.version !== version || source.main !== 'bundles/main.js') throw new Error('Signal 源码应用入口不匹配');
    return runtimeCandidate({ executable, args: [appDirectory], cwd: appDirectory, windowHost, version, commit }, appDirectory, BUNDLES, manifest.artifacts);
  } catch (error) { return { available: false, reason: error.message }; }
}

function readSignalRuntime(root, manifestFile) {
  const candidate = locateSignalRuntime(root, manifestFile);
  if (!candidate.available) return candidate;
  try { return { available: true, reason: '', runtime: candidate.getRuntime() }; }
  catch (error) { return { available: false, reason: error.message }; }
}

module.exports = { readSignalRuntime, locateSignalRuntime, locateInstalledSignalRuntime, UPSTREAM_VERSION, UPSTREAM_COMMIT, BUNDLES, INSTALLED_FILES, hashFile };
