'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
const { WebSocket } = require('ws');

const { FLYME_SIGNAL_URL: url, FLYME_SIGNAL_TOKEN: token, FLYME_SIGNAL_ACCOUNT_ID: accountId, FLYME_SIGNAL_DATA_DIR: profile } = process.env;
if (!/^ws:\/\/127\.0\.0\.1:\d+\/signal$/.test(url) || !/^[a-f0-9]{64}$/.test(token) ||
    !['alpha', 'beta'].includes(accountId) || !profile || path.basename(path.dirname(profile)) !== 'signal') {
  throw new Error('Isolated managed Signal fixture launch required');
}
app.setPath('userData', profile);
app.setPath('sessionData', profile);

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 640, height: 480, frame: false, show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  await win.loadURL('data:text/html,' + encodeURIComponent('<!doctype html><title>Managed Signal window fixture</title><p>Isolated managed window</p>'));
  const bytes = win.getNativeWindowHandle();
  const handle = (bytes.length === 8 ? bytes.readBigUInt64LE() : BigInt(bytes.readUInt32LE())).toString();
  const marker = { accountId, pid: process.pid, handle, profile: app.getPath('userData') };
  fs.writeFileSync(path.join(profile, 'fixture-window.json'), JSON.stringify(marker));

  const ws = new WebSocket(url, { headers: { Authorization: 'Bearer ' + token } });
  ws.once('open', () => ws.send(JSON.stringify({ type: 'hello', version: 2, pid: process.pid, handle })));
  ws.on('message', body => {
    const message = JSON.parse(body.toString());
    if (message.type === 'presentation') {
      if (message.active) win.showInactive(); else win.hide();
      ws.send(JSON.stringify({ type: 'presented', id: message.id, active: message.active, ok: win.isVisible() === message.active }));
    }
    if (message.type === 'hello') {
      ws.send(JSON.stringify({ type: 'state', linked: false, unread: 0 }));
    }
    if (message.type === 'event' && message.name === 'shutdown') {
      fs.appendFileSync(path.join(profile, 'fixture-graceful-exits.txt'), process.pid + '\n');
      app.quit();
    }
  });
  app.once('will-quit', () => ws.close());
}).catch(error => {
  fs.writeFileSync(path.join(profile, 'fixture-error.txt'), error.message);
  app.exit(1);
});
