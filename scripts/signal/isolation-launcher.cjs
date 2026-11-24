'use strict';
// Controlled test launcher; the generated Signal bundle remains untouched.
const path = require('node:path');
const { app } = require('electron');
require('./isolation-bootstrap.cjs');
const guard = globalThis.__signalIsolationGuard;
if (!guard || app.setAsDefaultProtocolClient !== guard.protocol || app.setLoginItemSettings !== guard.loginItem) {
  throw new Error('Isolation guard failed to install');
}
const source = path.resolve(__dirname, '../../output/signal-work-20261116/upstream');
// Electron exposes getAppPath but not setAppPath. This test-only override lets
// the unmodified bundle resolve the original source config and assets.
app.getAppPath = () => source;
if (app.getAppPath() !== source) throw new Error('Cannot redirect test launcher app path');
console.log(`ISOLATION_FIXTURE app-path-redirected ${source}`);
const preflight = process.env.SIGNAL_ISOLATION_PREFLIGHT === '1';
delete process.env.SIGNAL_ISOLATION_PREFLIGHT;
if (preflight) require('./isolation-preflight.cjs');
else require(path.join(source, 'bundles', 'main.js'));
