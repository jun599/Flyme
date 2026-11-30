'use strict';
// Seed the official Electron downloader's project-local cache from an already
// downloaded archive. The pinned npm package supplies the expected checksum.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');

async function main() {
  const root = path.resolve(__dirname, '../..');
  const work = process.argv[3] ? path.resolve(process.argv[3]) : path.join(root, 'output/signal-work-20261116');
  const electron = path.join(work, 'upstream/node_modules/electron');
  const version = JSON.parse(fs.readFileSync(path.join(electron, 'package.json'), 'utf8')).version;
  const source = JSON.parse(fs.readFileSync(path.join(work, 'upstream/package.json')));
  require('./apply-integration.cjs').integrationManifest(source.version);
  if (version !== source.devDependencies.electron) throw Error('Unexpected Signal Electron version');
  const archive = process.argv[2] && path.resolve(process.argv[2]);
  if (!archive) throw Error('Pass the downloaded official Electron ZIP path');
  const name = `electron-v${version}-win32-x64.zip`;
  const expected = JSON.parse(fs.readFileSync(path.join(electron, 'checksums.json'), 'utf8'))[name];
  const actual = createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
  if (!expected || actual !== expected) throw Error('Electron archive checksum mismatch');
  const requireElectron = createRequire(fs.realpathSync(path.join(electron, 'install.js')));
  const { Cache } = await import(pathToFileURL(path.join(path.dirname(requireElectron.resolve('@electron/get')), 'Cache.js')).href);
  const cache = new Cache(path.join(work, 'electron-cache'));
  const target = cache.getCachePath(`https://github.com/electron/electron/releases/download/v${version}/${name}`, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (fs.existsSync(target)) {
    if (createHash('sha256').update(fs.readFileSync(target)).digest('hex') !== expected) throw Error('Existing Electron cache differs; preserved for inspection');
  } else fs.copyFileSync(archive, target, fs.constants.COPYFILE_EXCL);
  console.log(JSON.stringify({ target, sha256: actual }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
