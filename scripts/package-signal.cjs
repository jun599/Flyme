'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { BUNDLES, INSTALLED_FILES, UPSTREAM_VERSION, hashFile, readSignalRuntime } = require('../src/signal-runtime.cjs');

const electronFiles = [
  'Signal.exe', 'chrome_100_percent.pak', 'chrome_200_percent.pak', 'd3dcompiler_47.dll',
  'dxcompiler.dll', 'electron_wer.dll', 'ffmpeg.dll', 'icudtl.dat', 'LICENSE.electron.txt',
  'LICENSES.chromium.html', 'resources.pak', 'snapshot_blob.bin', 'v8_context_snapshot.bin',
  'version', 'vk_swiftshader_icd.json', 'vk_swiftshader.dll', 'vulkan-1.dll'
];

function prepareSignalDistribution(root, distribution) {
  if (!distribution) throw new Error('请设置 FREE_SIGNAL_DISTRIBUTION 指向已构建的 Signal win-unpacked 目录');
  const recordFile = process.env.FREE_SIGNAL_BUILD_RECORD || path.join(root, 'runtime/signal/runtime.json');
  const validated = readSignalRuntime(root, recordFile);
  if (!validated.available) throw new Error(validated.reason);
  if (validated.runtime.version !== UPSTREAM_VERSION) throw new Error('安装包要求 Signal ' + UPSTREAM_VERSION + ' 的构建记录，请设置 FREE_SIGNAL_BUILD_RECORD');
  const record = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
  if (record.protocol !== 3) throw new Error('安装版需要已验证的 Signal 协议 3 构建');
  return verifySignalDistribution(distribution, validated.runtime, record.artifacts);
}

function verifySignalDistribution(distribution, runtime, bundles) {
  const source = path.resolve(distribution);
  const asar = require(require.resolve('@electron/asar', { paths: [runtime.cwd] }));
  const archive = path.join(source, 'resources/app.asar');
  const metadata = JSON.parse(asar.extractFile(archive, 'package.json'));
  if (metadata.version !== runtime.version || metadata.main !== 'bundles/main.js') throw new Error('Signal 发行包版本或入口不匹配');
  for (const name of BUNDLES) {
    const contents = asar.extractFile(archive, path.normalize(name));
    if (createHash('sha256').update(contents).digest('hex') !== bundles[name]) {
      throw new Error('Signal 发行包与已验证代码不一致：' + name);
    }
  }

  const files = new Set([...electronFiles, 'resources/app.asar', 'resources/licenses/LICENSE', 'resources/licenses/ACKNOWLEDGMENTS.md']);
  for (const name of fs.readdirSync(path.join(source, 'locales'))) {
    if (!/^[\w-]+\.pak$/.test(name)) throw new Error('Signal 语言包目录包含其他文件：' + name);
    files.add('locales/' + name);
  }
  if (!files.has('locales/en-US.pak')) throw new Error('Signal 缺少默认语言资源');
  for (const entry of asar.listPackage(archive)) {
    const local = entry.slice(1);
    const info = asar.statFile(archive, local, false);
    if (!info.unpacked || 'files' in info) continue;
    const name = local.split(path.sep).join('/');
    if (name.split('/').some(part => part === '.' || part === '..' || !part) ||
        (name !== 'build/icons/win/icon.ico' && !/^node_modules\/[\w@+./-]+\.node$/.test(name))) {
      throw new Error('Signal 包含未识别的外部应用资源：' + name);
    }
    const external = 'resources/app.asar.unpacked/' + name;
    if (info.integrity?.algorithm !== 'SHA256' || hashFile(path.join(source, external)) !== info.integrity.hash) {
      throw new Error('Signal 外部应用资源与 ASAR 清单不匹配：' + name);
    }
    files.add(external);
  }
  const directories = new Set();
  for (const name of files) {
    for (let dir = path.posix.dirname(name); dir !== '.'; dir = path.posix.dirname(dir)) directories.add(dir);
  }
  for (const dir of ['', ...directories]) {
    const full = path.join(source, dir);
    if (!fs.lstatSync(full).isDirectory()) throw new Error('Signal 发行目录不是普通目录：' + full);
    for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
      const name = path.posix.join(dir, entry.name);
      if (!(entry.isFile() && files.has(name)) && !(entry.isDirectory() && directories.has(name))) {
        throw new Error('Signal 发行目录包含未声明的文件或链接：' + name);
      }
    }
  }
  for (const name of files) {
    if (!fs.lstatSync(path.join(source, name)).isFile()) throw new Error('Signal 发行文件缺失或不是普通文件：' + name);
  }
  return { source, files, runtime };
}

function copySignalDistribution(plan, output) {
  const target = path.join(output, 'resources/signal');
  for (const name of plan.files) {
    const destination = path.join(target, 'client', name);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(plan.source, name), destination, fs.constants.COPYFILE_EXCL);
  }
  fs.copyFileSync(plan.runtime.windowHost, path.join(target, 'SignalWindowHost.exe'), fs.constants.COPYFILE_EXCL);
  const manifest = {
    schema: 2, protocol: 3, upstreamVersion: plan.runtime.version, upstreamCommit: plan.runtime.commit,
    artifacts: Object.fromEntries(INSTALLED_FILES.map(name => [name, hashFile(path.join(target, name))]))
  };
  fs.writeFileSync(path.join(target, 'runtime.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
}

module.exports = { prepareSignalDistribution, verifySignalDistribution, copySignalDistribution, electronFiles };
