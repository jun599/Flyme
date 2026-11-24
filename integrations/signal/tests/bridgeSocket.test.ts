// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { once, EventEmitter } from 'node:events';
import { it } from 'node:test';
import { BridgeSocket } from '../overlay/ts/flyme/BridgeSocket.node.ts';

const require = createRequire(import.meta.url);
const { SignalLocalBridge } = require('../../../src/signal-bridge.cjs');

it(
  'authenticates to the real Flyme host and correlates concurrent replies',
  { timeout: 7500 },
  async t => {
    const events = new EventEmitter();
    const host = new SignalLocalBridge({
      onPointerFocus: (id: string) => events.emit('pointer-focus', id),
    });
    const url = await host.start();
    t.after(() => host.close());
    const reg = host.register('fixture', {
      configuration: (conversationId: string) => ({ conversationId }),
      request: async (request: { text: string; revision: number }) => {
        if (request.text === 'first')
          await new Promise(resolve => setTimeout(resolve, 20));
        return {
          text: `translated ${request.text}`,
          revision: request.revision,
          cached: false,
        };
      },
      cancel: () => true,
      configure: () => 1,
    });
    reg.bindProcess(process.pid);
    const handshake = once(events, 'ready');
    const socket = new BridgeSocket(
      url,
      reg.token,
      '18446744073709551615',
      () => events.emit('ready'),
      event => events.emit(event.name, event.payload),
      () => {
        if (events.listenerCount('error'))
          events.emit(
            'error',
            new Error('Disconnected before host acknowledgment')
          );
      }
    );
    t.after(() => socket.close());
    await handshake;
    assert.deepEqual(
      await socket.request('configuration', randomUUID(), {
        conversationId: 'fixture-chat',
      }),
      { conversationId: 'fixture-chat' }
    );
    const translate = (text: string) => {
      const requestId = randomUUID();
      return socket.request('translate', requestId, {
        requestId,
        text,
        revision: 1,
      });
    };
    assert.deepEqual(
      await Promise.all([translate('first'), translate('second')]),
      [
        { text: 'translated first', revision: 1, cached: false },
        { text: 'translated second', revision: 1, cached: false },
      ]
    );
    const presented = once(events, 'presentation');
    await reg.present(true);
    assert.deepEqual(await presented, [{ active: true }]);
    const pointerFocus = once(events, 'pointer-focus');
    socket.report({ type: 'pointer-focus' });
    assert.deepEqual(await pointerFocus, ['fixture']);
    const hidden = once(events, 'presentation');
    await reg.present(false);
    assert.deepEqual(await hidden, [{ active: false }]);
  }
);

it('removes all credentials from the launch environment before creating a window', async () => {
  const { consumeManagedLaunch } =
    await import('../overlay/ts/flyme/managedLaunch.node.ts');
  const dir = process.cwd();
  const env = {
    FLYME_SIGNAL_URL: 'ws://127.0.0.1:45678/signal',
    FLYME_SIGNAL_TOKEN: 'a'.repeat(64),
    FLYME_SIGNAL_ACCOUNT_ID: 'fixture',
    FLYME_SIGNAL_DATA_DIR: dir,
    OTHER: 'preserved',
  };
  assert.deepEqual(consumeManagedLaunch(env), {
    url: 'ws://127.0.0.1:45678/signal',
    token: 'a'.repeat(64),
    dataDir: dir,
  });
  assert.deepEqual(env, { OTHER: 'preserved' });
  assert.equal(consumeManagedLaunch(env), null);
  assert.throws(
    () => consumeManagedLaunch({ FLYME_SIGNAL_URL: 'external' }),
    /Invalid Flyme/
  );
});
