'use strict';

// Run with Signal's pinned Node.js version, which loads the actual TypeScript overlay.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { WebSocketServer } = require('ws');
const { syncBuiltinESMExports } = require('node:module');

test('the managed client acknowledges an unsuccessful show, remains available to hide and report unread, and rejects malformed commands', { timeout: 5000 }, async t => {
  const { BridgeSocket } = await import('../integrations/signal/overlay/ts/flyme/BridgeSocket.node.ts');
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  t.after(() => {
    for (const socket of server.clients) socket.terminate();
    return new Promise(resolve => server.close(resolve));
  });
  await once(server, 'listening');
  const ready = Promise.withResolvers();
  const disconnected = Promise.withResolvers();
  const connected = once(server, 'connection');
  const client = new BridgeSocket(`ws://127.0.0.1:${server.address().port}`, 'test', '42', ready.resolve, event => {
    if (event.name === 'presentation' && event.payload.active) {
      throw new Error('Native container was already hidden');
    }
  }, disconnected.resolve);
  const [socket] = await connected;
  const nextMessage = async () => JSON.parse((await once(socket, 'message'))[0]);
  assert.deepEqual(await nextMessage(), { type: 'hello', version: 3, pid: process.pid, handle: '42' });
  socket.send(JSON.stringify({ type: 'hello', version: 3 }));
  await ready.promise;
  for (const [id, active] of [[1, true], [2, false]]) {
    const reply = nextMessage();
    socket.send(JSON.stringify({ type: 'presentation', id, active }));
    assert.deepEqual(await reply, { type: 'presented', id, active, ok: !active });
  }
  const report = nextMessage();
  client.report({ type: 'state', linked: true, unread: 7 });
  assert.deepEqual(await report, { type: 'state', linked: true, unread: 7 });
  const closed = once(socket, 'close');
  socket.send(JSON.stringify({ type: 'presentation', id: 3, active: 1 }));
  await Promise.all([closed, disconnected.promise]);
});

test('Google wait renews only its own Signal translation while other RPCs still time out', {timeout: 5000}, async t => {
  const { BridgeSocket } = await import('../integrations/signal/overlay/ts/flyme/BridgeSocket.node.ts');
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  t.after(() => {
    for (const socket of server.clients) socket.terminate();
    return new Promise(resolve => server.close(resolve));
  });
  await once(server, 'listening');
  const ready = Promise.withResolvers();
  const connected = once(server, 'connection');
  const client = new BridgeSocket(`ws://127.0.0.1:${server.address().port}`, 'test', '42', ready.resolve, () => {}, () => {});
  const [socket, upgrade] = await connected;
  assert.equal(upgrade.headers['x-flyme-translation-wait'], '1');
  await once(socket, 'message');
  const send = frame => socket.send(JSON.stringify(frame));
  send({type:'hello',version:3});
  await ready.promise;
  // Use real Node Timeout handles. MockTimers.refresh() on Node 24 does not
  // extend the deadline the way a running Signal main process does.
  const timers = require('node:timers');
  const nativeTimeout = timers.setTimeout;
  const watchdog = t.mock.method(timers,'setTimeout',(fn,ms,...args) =>
    nativeTimeout(fn,ms === 60000 ? 700 : ms,...args));
  syncBuiltinESMExports();
  t.after(() => {watchdog.mock.restore();syncBuiltinESMExports();});
  const wait = client.request('translate','waiting',{});
  const endsNormally = assert.rejects(client.request('translate','ordinary',{}), /timed out/);
  const config = assert.rejects(client.request('configuration','configuration',{}), /timed out/);
  const abandoned = assert.rejects(client.request('translate','lost-progress',{}), /timed out/);
  const barrier = id => new Promise(resolve => {
    const check = raw => {
      const frame = JSON.parse(raw);
      if (frame.type !== 'presented' || frame.id !== id) return;
      socket.off('message',check);
      resolve();
    };
    socket.on('message',check);
    send({type:'presentation',id,active:false});
  });
  // Drain outgoing requests before using the ordered presentation acknowledgement as a barrier.
  await barrier(1);
  send({type:'translation-wait',id:'lost-progress'});
  const pulse = setInterval(() => send({type:'translation-wait',id:'waiting'}),100);
  t.after(() => clearInterval(pulse));
  await barrier(2);
  await Promise.all([endsNormally, config]);
  send({type:'response',id:'waiting',result:{text:'译文'}});
  assert.deepEqual(await wait,{text:'译文'});
  clearInterval(pulse);
  await abandoned;
  client.close();
});
