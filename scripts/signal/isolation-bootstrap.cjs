'use strict';
// Test-only preloaded guard. It leaves Signal's userData selection and bundle intact.
if (process.type === 'browser') {
  const { app, ipcMain } = require('electron');
  const fs = require('node:fs');
  if (!app || !ipcMain) throw new Error('Electron browser APIs unavailable to isolation guard');
  const mark = (event, value = '') => process.stdout.write(`ISOLATION_FIXTURE ${event} ${value}\n`);
  mark('loaded');
  app.setAsDefaultProtocolClient = scheme => { mark('protocol-blocked', scheme); return false; };
  app.setLoginItemSettings = () => { mark('login-item-blocked'); };
  globalThis.__signalIsolationGuard = Object.freeze({
    protocol: app.setAsDefaultProtocolClient, loginItem: app.setLoginItemSettings,
  });
  app.on('ready', () => {
    for (const name of ['userData', 'sessionData']) mark(`ready-${name}`, app.getPath(name));
  });
  app.on('second-instance', () => mark('second-instance'));
  app.on('will-quit', () => mark('will-quit'));
  app.on('browser-window-created', (_event, window) => {
    mark('window-created');
    const contents = window.webContents;
    let timer;
    const stop = () => { if (timer) clearInterval(timer); timer = undefined; };
    window.once('closed', stop);
    app.once('will-quit', stop);
    contents.once('did-finish-load', () => {
      mark('document-loaded');
      const deadline = Date.now() + 120000;
      let pending = false;
      let lastState;
      timer = setInterval(async () => {
        if (Date.now() >= deadline || contents.isDestroyed()) { stop(); return; }
        if (pending) return;
        pending = true;
        try {
          const state = await contents.executeJavaScript("({ qr: Boolean(document.querySelector('.module-InstallScreenQrCodeNotScannedStep')), entry: Boolean(document.querySelector('.EntryPoint--SignalLogo')), installError: Boolean(document.querySelector('.module-InstallScreenErrorStep')), appRoot: Boolean(document.querySelector('#app')) })");
          const encoded = JSON.stringify(state);
          if (encoded !== lastState) { mark('ui-state', encoded); lastState = encoded; }
          if (state.qr || state.entry) { mark('unlinked-ui-ready', state.qr ? 'qr' : 'entry-point'); stop(); }
        } catch (error) {
          // Navigation or destruction can invalidate a probe; the next poll retries.
          if (!contents.isDestroyed()) mark('ui-probe-error', error.message);
        } finally { pending = false; }
      }, 500);
      timer.unref();
    });
  });
  ipcMain.on('now-ready-for-shutdown', () => mark('renderer-shutdown-ready'));
  const quitFile = process.env.SIGNAL_ISOLATION_QUIT_FILE;
  if (!quitFile) throw new Error('Isolation quit request path missing');
  delete process.env.SIGNAL_ISOLATION_QUIT_FILE;
  const quitPoll = setInterval(() => {
    if (fs.existsSync(quitFile)) {
      clearInterval(quitPoll);
      mark('quit-requested');
      app.quit();
    }
  }, 250);
  quitPoll.unref();
  app.once('will-quit', () => clearInterval(quitPoll));
}


