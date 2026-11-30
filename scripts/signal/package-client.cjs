'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { integrationManifest } = require('./apply-integration.cjs');

// Build from the verified production bundles. Use Signal's locked builder, files,
// native dependency selection, ASAR integrity resource, locale and fuse hooks.
function packageClient({ source, electronDist, destination, stickerDependencies, pnpmBin, artifacts }) {
  const upstream = JSON.parse(fs.readFileSync(path.join(source, 'package.json')));
  integrationManifest(upstream.version);
  if (upstream.main !== 'bundles/main.js') throw Error('Unexpected Signal main entry');
  if (fs.readFileSync(path.join(electronDist, 'version'), 'utf8').trim() !== upstream.devDependencies.electron) throw Error('Unexpected Signal Electron version');
  if (fs.existsSync(destination)) throw Error('Build output already exists: ' + destination);
  fs.mkdirSync(destination, { recursive: true });
  const assets = path.join(destination, 'build-inputs');
  const configDir = path.join(assets, 'config');
  fs.mkdirSync(configDir, { recursive: true });
  // The embedded child must be updated as part of Flyme, even if opened directly.
  const config = JSON.parse(fs.readFileSync(path.join(source, 'config/local-production.json')));
  fs.writeFileSync(path.join(configDir, 'local-production.json'), JSON.stringify({ ...config, updatesEnabled: false }));

  const env = { ...process.env, SIGNAL_ENV: 'production', CSC_IDENTITY_AUTO_DISCOVERY: 'false' };
  const pathKey = Object.keys(env).find(name => name.toLowerCase() === 'path');
  if (pnpmBin) env[pathKey] = pnpmBin + path.delimiter + process.env.PATH;
  delete env.ELECTRON_RUN_AS_NODE;
  function run(args, cwd) {
    const task = spawnSync(process.execPath, args, { cwd, env, stdio: 'inherit', windowsHide: true });
    if (task.error) throw task.error;
    if (task.status !== 0) throw Error('Build tool failed: ' + args.join(' ') + ' (' + task.status + ')');
  }
  const sticker = path.join(assets, 'sticker-creator');
  fs.cpSync(path.join(source, 'sticker-creator'), sticker, {
    recursive: true, filter: file => !['node_modules', 'dist'].includes(path.basename(file)),
  });
  fs.symlinkSync(fs.realpathSync(stickerDependencies), path.join(sticker, 'node_modules'), 'junction');
  run([path.join(stickerDependencies, '@indutny/protopiler/bin/cli.mjs'), '--output', 'src/util/protos.js', '--typedefs', 'src/util/protos.d.ts', './protos'], sticker);
  run([path.join(stickerDependencies, 'vite/bin/vite.js'), 'build', '--base=./'], sticker);

  const builderConfig = {
    ...upstream.build,
    files: [
      ...upstream.build.files.filter(rule => rule !== 'config/local-${env.SIGNAL_ENV}.json' && rule !== 'sticker-creator/dist/**'),
      { from: configDir, to: 'config', filter: ['local-production.json'] },
      { from: path.join(sticker, 'dist'), to: 'sticker-creator/dist', filter: ['**/*'] },
    ],
    npmRebuild: false,
    electronDist,
    directories: { ...upstream.build.directories, output: destination },
    win: { ...upstream.build.win, signExecutable: false },
    extraMetadata: { ...upstream.build.extraMetadata, environment: 'production' },
  };
  const configFile = path.join(destination, 'client-builder.json');
  fs.writeFileSync(configFile, JSON.stringify(builderConfig, null, 2));
  run(['--import=tsx', 'node_modules/electron-builder/cli.js', '--config', configFile, '--win', 'dir', '--x64', '--publish', 'never'], source);
  const release = path.join(destination, 'win-unpacked');
  const resources = path.join(release, 'resources');
  // Local Electron distributions also ship the development-only default application.
  fs.rmSync(path.join(resources, 'default_app.asar'), { force: true });
  const licenseDir = path.join(resources, 'licenses');
  fs.mkdirSync(licenseDir);
  for (const name of ['LICENSE', 'ACKNOWLEDGMENTS.md']) fs.copyFileSync(path.join(source, name), path.join(licenseDir, name));
  const asar = require(path.join(source, 'node_modules/@electron/asar'));
  const archive = path.join(resources, 'app.asar');
  const read = key => asar.extractFile(archive, path.normalize(key));
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  for (const [name, hash] of Object.entries(artifacts)) {
    if (sha(read(name)) !== hash) throw Error('Packaged Signal bundle mismatch: ' + name);
  }
  if (JSON.parse(read('config/local-production.json')).updatesEnabled !== false) throw Error('Signal updater configuration mismatch');
  for (const name of ['_locales/keys.json', '_locales/en/values.json', '_locales/zh-CN/values.json', 'sticker-creator/dist/index.html']) read(name);
  const entries = asar.listPackage(archive);
  const native = entries.filter(name => name.endsWith('.node')).map(name => name.slice(1));
  for (const name of ['libsignal-client', 'libringrtc', 'sqlcipher', 'windows-ucv', 'simple-windows-notifications']) {
    if (!native.some(file => file.includes(name) && fs.statSync(path.join(archive + '.unpacked', file)).isFile())) throw Error('Missing native dependency: ' + name);
  }
  const report = { version: upstream.version, electron: upstream.devDependencies.electron, builder: upstream.devDependencies['electron-builder'], artifacts, native, archiveEntries: entries.length, archiveSHA256: sha(fs.readFileSync(archive)), executableSHA256: sha(fs.readFileSync(path.join(release, 'Signal.exe'))) };
  fs.writeFileSync(path.join(destination, 'client-build.json'), JSON.stringify(report, null, 2) + '\n');
  return release;
}

if (require.main === module) {
  const [registration, output, stickerModules, pnpm] = process.argv.slice(2);
  if (!registration || !output) throw Error('Usage: node package-client.cjs <verified runtime.json> <new output> [sticker node_modules] [pnpm bin folder]');
  const runtime = JSON.parse(fs.readFileSync(registration));
  console.log(packageClient({ source: runtime.appDirectory, electronDist: path.dirname(runtime.executable), destination: path.resolve(output), stickerDependencies: path.resolve(stickerModules || path.join(runtime.appDirectory, 'sticker-creator/node_modules')), pnpmBin: pnpm && path.resolve(pnpm), artifacts: runtime.artifacts }));
}
module.exports = { packageClient };
