'use strict';

// Build the pinned Signal source in the dedicated output directory. This script
// does not install system tools, create a package, or run Signal.
const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');
const work = path.join(root, 'output', 'signal-work-20261116');
const source = path.join(work, 'upstream');
const nodeDir = path.join(work, 'tools', 'node-v24.22.1-win-x64');
const node = path.join(nodeDir, 'node.exe');
const pnpm = path.join(work, 'tools', 'pnpm', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs');
const commitSha = 'cb584b71326470abb8865bee5dd8c1b4631cbf9c';
const treeSha = '6f46edae3521c5e6b6261705cb68a5828245f0ca';

async function main() {
  const manifest = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
  if (manifest.version !== '8.35.0' || manifest.engines.node !== '24.22.1' || manifest.devEngines.packageManager.version !== '11.24.0') {
    throw new Error('Unexpected Signal source or tool version');
  }
  const metadataPath = path.join(work, 'official-commit.json');
  let commit;
  if (fs.existsSync(metadataPath)) {
    commit = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
  } else {
    const response = await fetch(`https://api.github.com/repos/signalapp/Signal-Desktop/git/commits/${commitSha}`, {
      headers: { 'User-Agent': 'free-signal-source-build', Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) throw new Error(`GitHub commit metadata HTTP ${response.status}`);
    commit = await response.json();
  }
  if (commit.sha !== commitSha || commit.tree.sha !== treeSha) throw new Error('Unexpected commit or tree');
  const time = Date.parse(commit.committer.date);
  if (!Number.isFinite(time)) throw new Error('Invalid commit timestamp');
  fs.writeFileSync(path.join(work, 'official-commit.json'), `${JSON.stringify(commit, null, 2)}\n`);
  const buildHome = path.join(work, 'build-home');
  const buildTemp = path.join(work, 'temp');
  fs.mkdirSync(buildHome, { recursive: true });
  fs.mkdirSync(buildTemp, { recursive: true });
  const env = {
    ...process.env,
    USERPROFILE: buildHome,
    TEMP: buildTemp,
    TMP: buildTemp,
    // gyp writes UTF-8 MSBuild files but reopens them using Python's default.
    // Keep rebuilds in this Chinese workspace path independent of Windows ACP.
    PYTHONUTF8: '1',
    PATH: `${nodeDir}${path.delimiter}${process.env.PATH}`,
    SOURCE_DATE_EPOCH: String(Math.floor(time / 1000)),
    npm_config_cache: path.join(work, 'npm-cache'),
    npm_config_devdir: path.join(work, 'node-gyp-cache'),
    ELECTRON_CACHE: path.join(work, 'electron-cache'),
    electron_config_cache: path.join(work, 'electron-cache'),
    ELECTRON_BUILDER_CACHE: path.join(work, 'electron-builder-cache'),
    PNPM_HOME: path.join(work, 'pnpm-home'),
  };
  for (const args of [
    [pnpm, 'install', '--frozen-lockfile', '--store-dir', path.join(work, 'pnpm-store')],
    // Electron 45 downloads its runtime on demand; native rebuild does not do it.
    [path.join(source, 'node_modules', 'electron', 'install.js')],
    [pnpm, 'run', 'generate'],
  ]) {
    const result = spawnSync(node, args, { cwd: source, env, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });



