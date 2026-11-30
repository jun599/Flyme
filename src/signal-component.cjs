'use strict';

const fs = process.versions.electron ? require('original-fs') : require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { locateSignalRuntime, locateInstalledSignalRuntime } = require('./signal-runtime.cjs');
// Earlier Flyme hosts cannot honor ephemeral translation requests. Keep their
// existing component feed intact when shipping this client's integration.
const FEED = 'https://104.194.153.247/flyme/signal/v3/latest.json';
const MANIFEST_LIMIT = 16384;
const MAX_ARCHIVE = 1024 ** 3;
const DIGEST = /^[a-f0-9]{64}$/;
const COMMIT = /^[a-f0-9]{40}$/;
const BUILD = /^build-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

function parts(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(version)) throw Error('Signal 版本号无效');
  return version.split('.').map(Number);
}
function compare(left, right) {
  const a = parts(left), b = parts(right);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
function archiveName(version) {
  parts(version);
  return 'Flyme-Signal-' + version + '-windows-x64.zip';
}
function manifest(value) {
  if (!value || value.schema !== 1 || value.platform !== 'win32' || value.arch !== 'x64' || value.protocol !== 3 ||
      typeof value.commit !== 'string' || !COMMIT.test(value.commit) || value.url !== archiveName(value.version) ||
      typeof value.sha256 !== 'string' || !DIGEST.test(value.sha256) ||
      !Number.isSafeInteger(value.size) || value.size <= 0 || value.size > MAX_ARCHIVE) {
    throw Error('Signal 组件更新清单不兼容或已损坏');
  }
  return value;
}

// Avoid following a directory junction when opening or cleaning a build. The
// app only ever creates these direct children of its own component directory.
function ordinaryDirectory(dir) {
  if (!fs.lstatSync(dir).isDirectory()) throw Error('Signal 组件路径不是普通目录');
}
function readSmallFile(file, limit = MANIFEST_LIMIT) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > limit) throw Error('Signal 组件记录类型或大小无效');
  return fs.readFileSync(file, 'utf8');
}
async function readSmallBody(body) {
  let size = 0;
  const chunks = [];
  for await (const chunk of body) {
    size += chunk.length;
    if (size > MANIFEST_LIMIT) throw Error('Signal 组件更新清单过大');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}
function pointer(value) {
  parts(value?.version);
  if (value.schema !== 1 || typeof value.commit !== 'string' || !COMMIT.test(value.commit) ||
      typeof value.folder !== 'string' || !BUILD.test(value.folder) || typeof value.manifestHash !== 'string' ||
      !DIGEST.test(value.manifestHash) || (value.previous !== undefined && (!BUILD.test(value.previous) || value.previous === value.folder))) {
    throw Error('Signal 已选组件记录无效');
  }
  return value;
}
function digest(text) { return createHash('sha256').update(text).digest('hex'); }

async function unzip(archive, directory, signal) {
  const script = fs.readFileSync(path.join(__dirname, 'signal-component-extract.ps1'), 'utf8');
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  try {
    await promisify(execFile)(powershell, ['-NoProfile','-NonInteractive','-EncodedCommand', Buffer.from(script,'utf16le').toString('base64')], {
      signal, windowsHide:true, env:{ ...process.env, FLYME_COMPONENT_ARCHIVE:archive, FLYME_COMPONENT_TARGET:directory }
    });
  } catch (error) {
    signal.throwIfAborted();
    throw Error('Signal 组件解压失败：' + (error.stderr?.trim().slice(0,400) || error.message), {cause:error});
  }
}

class SignalComponentStore {
  constructor({ root, directory, feedURL = FEED, localFeedDirectory, fetchImpl = globalThis.fetch }) {
    this.root = root;
    this.directory = path.resolve(directory);
    this.feed = new URL(feedURL);
    if (this.feed.href !== FEED && !(this.feed.protocol === 'http:' && ['127.0.0.1','[::1]'].includes(this.feed.hostname) && !this.feed.username && !this.feed.password)) {
      throw Error('Signal 组件更新源无效');
    }
    this.localFeed = localFeedDirectory && path.resolve(localFeedDirectory);
    this.fetch = fetchImpl;
    this.pending = new WeakMap();
    this.retired = new WeakMap();
    this.cached = null;
  }

  discover() {
    const bundled = locateSignalRuntime(this.root);
    try {
      try { ordinaryDirectory(this.directory); }
      catch (error) { if (error.code === 'ENOENT') return bundled; throw error; }
      let text;
      try { text = readSmallFile(path.join(this.directory, 'active.json')); }
      catch (error) { if (error.code === 'ENOENT') return bundled; throw error; }
      const active = pointer(JSON.parse(text));
      if (bundled.available && compare(bundled.version, active.version) >= 0) return bundled;
      if (this.cached?.text === text) return this.cached.candidate;
      const dir = path.join(this.directory, active.folder);
      ordinaryDirectory(dir);
      if (digest(readSmallFile(path.join(dir, 'runtime.json'))) !== active.manifestHash) throw Error('Signal 已选组件记录校验失败');
      const candidate = locateInstalledSignalRuntime(dir, active);
      this.cached = {text, candidate};
      return candidate;
    } catch (error) { return {available:false,reason:'Signal 已选组件不可用：' + error.message}; }
  }

  async body(name, signal) {
    if (this.localFeed) {
      ordinaryDirectory(this.localFeed);
      const filename = path.join(this.localFeed, name);
      if (!fs.lstatSync(filename).isFile()) throw Error('Signal 本地更新文件无效');
      return fs.createReadStream(filename, {signal});
    }
    const url = name === 'latest.json' ? this.feed : new URL(name, this.feed);
    const response = await this.fetch(url, {redirect:'error',cache:'no-store',signal,headers:{'Accept-Encoding':'identity'}});
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw Error('Signal 组件' + (name === 'latest.json' ? '清单' : '下载') + '请求失败（HTTP ' + response.status + '）');
    }
    return Readable.fromWeb(response.body);
  }

  async stage({signal: externalSignal, onProgress = () => {}} = {}) {
    const deadline = AbortSignal.timeout(10 * 60 * 1000);
    const signal = externalSignal ? AbortSignal.any([externalSignal, deadline]) : deadline;
    const current = this.discover();
    if (!current.available) throw Error(current.reason);
    const latest = manifest(JSON.parse(await readSmallBody(await this.body('latest.json', signal))));
    signal.throwIfAborted();
    if (compare(latest.version, current.version) <= 0) return null;
    await fs.promises.mkdir(this.directory, {recursive:true});
    ordinaryDirectory(this.directory);
    const folder = 'build-' + randomUUID();
    const dir = path.join(this.directory, folder), archive = dir + '.zip';
    await fs.promises.mkdir(dir);
    let keep = false;
    try {
      const hash = createHash('sha256');
      let bytes = 0, lastPercent = -1;
      const counter = new Transform({transform(chunk, encoding, callback) {
        bytes += chunk.length;
        if (bytes > latest.size) return callback(Error('Signal 组件下载大小超过清单'));
        hash.update(chunk);
        const percent = Math.floor(bytes * 100 / latest.size);
        if (lastPercent !== percent) { lastPercent = percent; onProgress(percent); }
        callback(null, chunk);
      }});
      await pipeline(await this.body(latest.url, signal), counter, fs.createWriteStream(archive,{flags:'wx'}), {signal});
      if (bytes !== latest.size || hash.digest('hex') !== latest.sha256) throw Error('Signal 组件下载校验不通过');
      await unzip(archive, dir, signal);
      const manifestHash = digest(readSmallFile(path.join(dir,'runtime.json')));
      const candidate = locateInstalledSignalRuntime(dir, latest);
      await candidate.verify();
      signal.throwIfAborted();
      const record = {schema:1, folder, version:latest.version, commit:latest.commit, manifestHash};
      const staged = Object.freeze({version:latest.version, commit:latest.commit, sha256:latest.sha256, candidate});
      await fs.promises.unlink(archive);
      this.pending.set(staged, record);
      keep = true;
      return staged;
    } finally {
      if (!keep) {
        await fs.promises.rm(archive, {force:true});
        await fs.promises.rm(dir, {recursive:true,force:true});
      }
    }
  }

  async discard(staged) {
    const record = this.pending.get(staged);
    const folder = record?.folder || this.retired.get(staged);
    if (!folder) return;
    await fs.promises.rm(path.join(this.directory, folder), {recursive:true,force:true});
    this.pending.delete(staged);
    this.retired.delete(staged);
  }

  async activate(staged) {
    const record = this.pending.get(staged);
    if (!record) throw Error('Signal 候选未就绪');
    const current = this.discover();
    if (!current.available) throw Error(current.reason);
    if (compare(record.version,current.version) <= 0) throw Error('Signal 候选已被新版本取代');
    const file = path.join(this.directory, 'active.json'), temp = file + '.' + randomUUID() + '.tmp';
    let old;
    try { old = pointer(JSON.parse(readSmallFile(file))); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const text = JSON.stringify(old ? {...record,previous:old.folder} : record) + '\n';
    const handle = await fs.promises.open(temp,'wx');
    try {
      try { await handle.writeFile(text); await handle.sync(); } finally { await handle.close(); }
      await fs.promises.rename(temp,file);
    } catch (error) { await fs.promises.rm(temp,{force:true}); throw error; }
    this.cached = {text, candidate:staged.candidate};
    this.pending.delete(staged);
    // Keep the previous selection for diagnosis, without accumulating a full
    // Electron distribution every time a successful update is replaced.
    if (old?.previous) this.retired.set(staged, old.previous);
  }
}
module.exports = { SignalComponentStore, archiveName, manifest };
