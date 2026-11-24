'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const profile = process.env.SIGNAL_INPUT_PROFILE;
const role = process.env.SIGNAL_INPUT_ROLE;
if (!profile || !['host', 'child'].includes(role)) throw new Error('Isolated input fixture required');
app.setPath('userData', path.resolve(profile));
globalThis.inputWindowEvents = [];
app.whenReady().then(async () => {
  const title = 'Signal input fixture ' + role;
  const win = new BrowserWindow({ width: 840, height: 640, frame: false, show: false, title,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  for (const event of ['focus', 'blur', 'show', 'hide']) win.on(event, () => globalThis.inputWindowEvents.push({ event, time: Date.now() }));
  const html = `<!doctype html><html><head><title>${title}</title></head><body style="margin:20px;background:${role === 'host' ? '#e0f2fe' : '#fef3c7'};font:20px sans-serif">
    <label>${role === 'host' ? 'Host input' : 'Child input'} <input id="draft" aria-label="${role} draft" style="font:20px sans-serif;width:340px;height:40px"></label>
    <p>Isolated input focus test. No network, account or message sending.</p>
    <script>window.inputEvents=[]; for(const type of ['pointerdown','mousedown','focusin','focusout','keydown','keyup','beforeinput','input']) document.addEventListener(type,event=>inputEvents.push({type,target:event.target.id,trusted:event.isTrusted,hasFocus:document.hasFocus(),active:document.activeElement?.id,time:Date.now()}),true);</script>
    </body></html>`;
  await win.loadURL('data:text/html,' + encodeURIComponent(html));
});
app.on('window-all-closed', () => app.quit());
