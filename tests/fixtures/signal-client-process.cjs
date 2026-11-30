'use strict';
// Local process fixture: exercises the real authenticated transport and lifecycle.
const fs = require('node:fs');
const path = require('node:path');
const { WebSocket } = require('ws');
const profile = process.env.FLYME_SIGNAL_DATA_DIR;
fs.mkdirSync(profile, { recursive: true });
if (process.argv.includes('--profile-busy-once') && !fs.existsSync(path.join(profile, 'fixture-busy'))) {
  fs.writeFileSync(path.join(profile, 'fixture-busy'), String(process.pid));
  process.exit(75);
}
fs.writeFileSync(path.join(profile, 'fixture-owner.json'), JSON.stringify({ pid: process.pid, accountId: process.env.FLYME_SIGNAL_ACCOUNT_ID }));
fs.writeFileSync(path.join(profile, 'fixture-environment.json'), JSON.stringify(['FREE_TEST_SECRET', 'SIGNAL_ENABLE_HTTP', 'NODE_OPTIONS', 'ELECTRON_RUN_AS_NODE', 'HTTPS_PROXY', 'MOCK_TEST'].filter(key => Object.hasOwn(process.env, key))));
fs.writeFileSync(path.join(profile, 'fixture-service-environment.json'), JSON.stringify({ environment: process.env.NODE_ENV ?? null, overrides: ['NODE_CONFIG', 'NODE_CONFIG_ENV', 'NODE_CONFIG_DIR', 'SIGNAL_CI_CONFIG'].filter(key => Object.hasOwn(process.env, key)) }));
if (process.argv.includes('--no-hello')) setInterval(() => {}, 1000);
else {
  const ws = new WebSocket(process.env.FLYME_SIGNAL_URL, { headers: { Authorization: 'Bearer ' + process.env.FLYME_SIGNAL_TOKEN } });
  const delayPresentation = process.argv.includes('--stall-presentation=' + process.env.FLYME_SIGNAL_ACCOUNT_ID);
  const withheld = [];
  let recovered = false;
  const acknowledge = message => ws.send(JSON.stringify({ type: 'presented', id: message.id, active: message.active, ok: true }));
  ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', version: delayPresentation ? 3 : 2, pid: process.pid, handle: String(process.pid) })));
  ws.on('message', data => {
    const message = JSON.parse(data.toString());
    if (message.type === 'presentation') {
      if (message.active && process.argv.includes('--exit-presentation=' + process.env.FLYME_SIGNAL_ACCOUNT_ID)) process.exit(0);
      if (delayPresentation && !recovered && (message.active || withheld.length)) {
        withheld.push(message);
        if (message.active) fs.writeFileSync(path.join(profile, 'fixture-stalled-show.json'), JSON.stringify({ id: message.id }));
        else ws.send(JSON.stringify({ type: 'state', linked: true, unread: 7 }));
      } else acknowledge(message);
    }
    if (message.type === 'hello') {
      ws.send(JSON.stringify({ type: 'state', linked: process.argv.includes('--linked'), unread: 0 }));
      if (process.argv.includes('--stale-outgoing')) {
        for (const conversationId of ['A', 'B']) ws.send(JSON.stringify({ type: 'context', conversationId, conversationTitle: conversationId, conversationType: 'private' }));
        ws.send(JSON.stringify({ type: 'request', id: 'old-draft', method: 'translate', params: { requestId: 'old-draft', revision: 1, direction: 'outgoing', conversationId: 'A', conversationType: 'private', text: 'test draft' } }));
      }
    }
    if (message.type === 'response') fs.writeFileSync(path.join(profile, 'fixture-response.json'), JSON.stringify(message));
    if (message.type === 'event' && message.name === 'configuration' && withheld.length) {
      recovered = true;
      for (const frame of withheld.splice(0)) {
        acknowledge(frame);
        if (frame.active) ws.send(JSON.stringify({ type: 'pointer-focus' }));
      }
      ws.send(JSON.stringify({ type: 'state', linked: true, unread: 8 }));
    }
    if (message.type === 'event' && message.name === 'configuration' && process.argv.includes('--translate-on-revision')) {
      ws.send(JSON.stringify({ type: 'request', id: 'after-clear', method: 'translate', params: {
        requestId: 'after-clear', revision: message.payload.revision, direction: 'incoming', conversationId: 'A', conversationType: 'private', text: 'public fixture'
      } }));
    }
    if (message.type === 'event' && message.name === 'shutdown') {
      fs.writeFileSync(path.join(profile, 'fixture-graceful-shutdown.json'), 'true');
      ws.close();
      process.exitCode = 0;
    }
  });
  ws.on('close', () => {
    if (!process.argv.includes('--drain-after-disconnect')) return process.exit();
    setTimeout(() => {
      fs.writeFileSync(path.join(profile, 'fixture-drained'), String(process.pid));
      process.exit();
    }, 150);
  });
}
