'use strict';

const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const integration = path.resolve(__dirname, '../../integrations/signal');
const overlay = path.join(integration, 'overlay');

function integrationManifest(version) {
  if (!['8.35.0', '8.36.0'].includes(version)) throw new Error('没有适用于该 Signal 版本的定制补丁：' + version);
  return require(path.join(integration, 'patches', 'v' + version + '.json'));
}

function existingFile(file) {
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error('补丁目标必须是普通文件：' + file);
    return fs.readFileSync(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  }
}

function destination(root, relative) {
  const segments = relative.split('/');
  if (segments.some(segment => !segment || segment === '.' || segment === '..')) {
    throw new Error('无效的补丁相对路径：' + relative);
  }
  let parent = root;
  for (const segment of segments.slice(0, -1)) {
    parent = path.join(parent, segment);
    try {
      if (!fs.lstatSync(parent).isDirectory()) throw new Error('补丁目录必须为普通目录：' + parent);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return path.join(root, ...segments);
}

function pendingOverlay(root, directory = overlay) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const source = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...pendingOverlay(root, source));
    } else if (entry.isFile()) {
      const target = destination(root, path.relative(overlay, source).split(path.sep).join('/'));
      const current = existingFile(target);
      if (!current) {
        files.push({ source, target });
      } else if (!current.equals(fs.readFileSync(source))) {
        throw new Error('目标已有不同的 Flyme 文件：' + target);
      }
    } else {
      throw new Error('无效的 Flyme overlay 文件：' + source);
    }
  }
  return files;
}

function gitApply(root, patch, check) {
  const result = spawnSync(
    'git', ['-c', 'core.autocrlf=false', 'apply', '--whitespace=nowarn', ...(check ? ['--check'] : []), patch],
    { cwd: root, encoding: 'utf8' }
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || 'Signal 补丁锚点检查失败');
}

function applyIntegration(root, { check = false } = {}) {
  root = fs.realpathSync(root);
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json')));
  const manifest = integrationManifest(version);
  const patch = path.join(integration, 'patches', manifest.patch || ('v' + version + '.patch'));
  const states = new Set();
  for (const [relative, { blob, patchedSha256 }] of Object.entries(manifest.files)) {
    const current = existingFile(destination(root, relative));
    if (!current) throw new Error('缺少固定版本的 Signal 原文件：' + relative);
    const rawBlob = createHash('sha1').update('blob ' + current.length + '\0').update(current).digest('hex');
    if (rawBlob === blob) {
      states.add('original');
    } else if (createHash('sha256').update(current).digest('hex') === patchedSha256) {
      states.add('patched');
    } else {
      throw new Error('Signal 源文件校验失败，保留现有文件：' + relative);
    }
  }
  if (states.size !== 1) throw new Error('Signal 源文件处于部分应用状态');
  const [state] = states;
  const files = pendingOverlay(root);
  if (state === 'original') gitApply(root, patch, true);
  if (!check) {
    for (const { source, target } of files) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    }
    if (state === 'original') gitApply(root, patch, false);
  }
  return state === 'patched' && !files.length ? 'already-applied' : check ? 'ready' : 'applied';
}

if (require.main === module) {
  try {
    const [target, option, ...extra] = process.argv.slice(2);
    if (!target || (option !== undefined && option !== '--check') || extra.length) {
      throw new Error('用法：node scripts/signal/apply-integration.cjs <Signal 源码目录> [--check]');
    }
    console.log('Signal · ' + applyIntegration(target, { check: option === '--check' }));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { applyIntegration, integrationManifest };
