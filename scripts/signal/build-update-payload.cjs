'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { applyIntegration, integrationManifest } = require('./apply-integration.cjs');
const { build } = require('./build-window-host.cjs');
const { packageClient } = require('./package-client.cjs');
const { verifySignalDistribution, copySignalDistribution } = require('../package-signal.cjs');
const { BUNDLES, hashFile } = require('../../src/signal-runtime.cjs');

// Package an already generated, pinned checkout without altering Flyme's current
// runtime manifest or touching any Signal account directory.
function buildUpdatePayload(source, destination) {
  source = fs.realpathSync(source);
  destination = path.resolve(destination);
  const upstream = JSON.parse(fs.readFileSync(path.join(source, 'package.json')));
  const { commit } = integrationManifest(upstream.version);
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8' }).trim();
  if (head !== commit) throw Error('Signal 源码提交与固定版本不符');
  if (process.versions.node !== upstream.engines.node) throw Error('请使用上游锁定的 Node ' + upstream.engines.node);
  if (applyIntegration(source, { check: true }) !== 'already-applied') throw Error('请先应用 Flyme 补丁并生成 Signal bundles');
  fs.mkdirSync(destination);
  const artifacts = Object.fromEntries(BUNDLES.map(name => [name, hashFile(path.join(source, name))]));
  const windowHost = build(path.join(destination, 'native'));
  const distribution = packageClient({
    source, artifacts, destination: path.join(destination, 'client-build'),
    electronDist: path.join(source, 'node_modules/electron/dist'),
    stickerDependencies: path.join(source, 'sticker-creator/node_modules')
  });
  const plan = verifySignalDistribution(distribution, { cwd: source, windowHost, version: upstream.version, commit }, artifacts);
  copySignalDistribution(plan, destination);
  return path.join(destination, 'resources/signal');
}

if (require.main === module) {
  try {
    const [source, destination, ...extra] = process.argv.slice(2);
    if (!source || !destination || extra.length) throw Error('用法：node scripts/signal/build-update-payload.cjs <已生成的定制源码> <新输出目录>');
    console.log(buildUpdatePayload(source, destination));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
