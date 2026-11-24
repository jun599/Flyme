'use strict';
// Integration fixture: use Signal's own development config/storagePath and bundle.
// Run only after the original source build succeeds. No real accounts are used.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const work = path.join(root, 'output', 'signal-work-20261116');
const source = path.join(work, 'upstream');
const electron = path.join(source, 'node_modules', 'electron', 'dist', 'electron.exe');
const launcherEntry = path.join(__dirname, 'isolation-launcher.cjs');
const runDir = path.join(work, 'isolation', `run-${Date.now()}-${randomUUID()}`);
const launcherDir = path.join(runDir, 'launcher');
const children = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function check(condition, message) { if (!condition) throw new Error(message); }
function start(name, profile, preflight = false) {
  const profileRoot = path.join(runDir, profile);
  const data = path.join(profileRoot, 'signal-data');
  const home = path.join(profileRoot, 'home');
  const roaming = path.join(profileRoot, 'roaming');
  const local = path.join(profileRoot, 'local');
  const temp = path.join(profileRoot, 'temp');
  for (const dir of [home, roaming, local, temp]) fs.mkdirSync(dir, { recursive: true });
  const env = { ...process.env, USERPROFILE: home, APPDATA: roaming, LOCALAPPDATA: local,
    TEMP: temp, TMP: temp, FREE_REBUILD_DATA_DIR: path.join(profileRoot, 'free-data'),
    NODE_ENV: 'development', NODE_CONFIG: JSON.stringify({ storagePath: data }) };
  for (const key of ['ELECTRON_RUN_AS_NODE', 'NODE_CONFIG_ENV', 'NODE_APP_INSTANCE', 'IS_BUNDLED', 'MOCK_TEST', 'SIGNAL_CI_CONFIG', 'NODE_OPTIONS', 'SIGNAL_ISOLATION_PREFLIGHT']) delete env[key];
  if (preflight) env.SIGNAL_ISOLATION_PREFLIGHT = '1';
  const quitFile = path.join(runDir, `${name}.quit-request`);
  env.SIGNAL_ISOLATION_QUIT_FILE = quitFile;
  const log = path.join(runDir, `${name}.log`);
  const fd = fs.openSync(log, 'w');
  const child = spawn(electron, [launcherDir], { cwd: source, env, windowsHide: true, stdio: ['pipe', fd, fd] });
  fs.closeSync(fd);
  const item = { child, data, log, name, quitFile, exited: false, code: null, error: null };
  child.on('error', error => { item.error = error; item.exited = true; });
  child.on('exit', (code, signal) => { item.exited = true; item.code = code; item.signal = signal; });
  children.push(item);
  return item;
}
function contents(item) { return fs.readFileSync(item.log, 'utf8'); }
async function waitFor(description, test, ms = 180000) {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (test()) return; await sleep(250); }
  throw new Error(`Timed out: ${description}`);
}
async function ready(item) {
  await waitFor(`${item.name} startup`, () => {
    if (item.error) throw item.error;
    if (item.exited) throw new Error(`${item.name} exited early: ${item.code}; see ${item.log}`);
    const log = contents(item);
    const sessionMatch = log.match(/^ISOLATION_FIXTURE ready-sessionData (.+)\r?$/m);
    if (sessionMatch) {
      const relative = path.relative(item.data.toLowerCase(), sessionMatch[1].trim().toLowerCase());
      check(!relative.startsWith('..') && !path.isAbsolute(relative), `${item.name} sessionData is outside its storagePath`);
    }
    return Boolean(sessionMatch) && log.includes('ISOLATION_FIXTURE loaded') &&
      log.includes(`ISOLATION_FIXTURE ready-userData ${item.data}`) &&
      log.includes('ISOLATION_FIXTURE protocol-blocked sgnl') &&
      log.includes('ISOLATION_FIXTURE protocol-blocked signalcaptcha') &&
      log.includes('ISOLATION_FIXTURE login-item-blocked') &&
      log.includes('ISOLATION_FIXTURE unlinked-ui-ready') &&
      fs.existsSync(path.join(item.data, 'sql', 'db.sqlite'));
  });
}
async function quit(item) {
  if (item.exited) throw new Error(`${item.name} exited before graceful shutdown`);
  fs.writeFileSync(item.quitFile, 'quit\n', { flag: 'wx' });
  await waitFor(`${item.name} graceful exit`, () => item.exited, 90000);
  const log = contents(item);
  check(item.code === 0 && !item.signal, `${item.name} failed to exit cleanly`);
  check(log.includes('ISOLATION_FIXTURE renderer-shutdown-ready'), `${item.name} renderer did not confirm shutdown`);
  check(log.includes('ISOLATION_FIXTURE will-quit'), `${item.name} did not reach will-quit`);
}
(async () => {
  fs.mkdirSync(runDir, { recursive: true });
  console.log(`Isolation evidence: ${runDir}`);
  check(fs.existsSync(electron), `Official Electron executable missing: ${electron}`);
  check(fs.existsSync(path.join(source, 'bundles', 'main.js')), 'Upstream generated main bundle missing');
  const manifest = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
  fs.mkdirSync(launcherDir, { recursive: true });
  fs.writeFileSync(path.join(launcherDir, 'package.json'), JSON.stringify({ name: manifest.name, productName: manifest.productName, version: manifest.version, main: 'main.cjs' }));
  fs.writeFileSync(path.join(launcherDir, 'main.cjs'), `require(${JSON.stringify(launcherEntry)});`);
  const preflight = start('preflight', 'preflight', true);
  await waitFor('guard preflight exit', () => preflight.exited, 60000);
  check(!preflight.error && preflight.code === 0 && contents(preflight).includes('ISOLATION_FIXTURE loaded') &&
    contents(preflight).includes('ISOLATION_PREFLIGHT passed'), 'Guard preflight failed; Signal was not started');
  const a = start('profile-a', 'a');
  const b = start('profile-b', 'b');
  await Promise.all([ready(a), ready(b)]);
  check(!a.exited && !b.exited && a.data !== b.data, 'Profiles are not concurrently running in separate directories');
  const duplicate = start('profile-a-duplicate', 'a');
  await waitFor('same-profile second process exit', () => duplicate.exited, 60000);
  check(!duplicate.error && duplicate.code === 0, 'Same-profile second process did not exit cleanly');
  check(contents(duplicate).includes('ISOLATION_FIXTURE loaded'), 'Guard not loaded in duplicate process');
  await waitFor('first process receives second-instance', () => contents(a).includes('ISOLATION_FIXTURE second-instance'), 30000);
  check(!a.exited && !b.exited, 'Original processes exited during lock check');
  await Promise.all([quit(a), quit(b)]);
  const result = { status: 'passed', source, electron, runDir, profiles: [a.data, b.data],
    paths: [a, b].map(item => ({
      userData: item.data,
      sessionData: contents(item).match(/^ISOLATION_FIXTURE ready-sessionData (.+)\r?$/m)[1].trim(),
      observedCacheDirectories: fs.readdirSync(item.data, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && /cache/i.test(entry.name))
        .map(entry => path.join(item.data, entry.name)),
    })),
    evidence: [a.log, b.log, duplicate.log], appPathOverriddenForTest: source,
    systemWritesIntercepted: ['protocol registration', 'login item'],
    limitations: 'No accounts linked; bootstrap intercepts system writes; no send/receive validation.' };
  fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
})().catch(async error => {
  console.error(error.stack);
  for (const item of children) if (!item.exited) { try { fs.writeFileSync(item.quitFile, 'quit\n', { flag: 'wx' }); } catch {} }
  await sleep(5000);
  for (const item of children) if (!item.exited) item.child.kill();
  process.exitCode = 1;
});



