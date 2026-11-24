'use strict';
// Safety preflight: this entry never loads Signal or invokes system write APIs.
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const data = JSON.parse(process.env.NODE_CONFIG).storagePath;
fs.mkdirSync(data, { recursive: true });
for (const name of ['userData', 'sessionData']) app.setPath(name, path.join(data));
const guard = globalThis.__signalIsolationGuard;
if (!guard || app.setAsDefaultProtocolClient !== guard.protocol || app.setLoginItemSettings !== guard.loginItem) {
  throw new Error('Isolation guard was not installed before app entry');
}
app.whenReady().then(() => {
  console.log('ISOLATION_PREFLIGHT passed');
  app.quit();
});

