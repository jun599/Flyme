// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { it } from 'node:test';
import { requiresFlymeComposer } from '../overlay/ts/flyme/SignalBridge.std.ts';

it('requires per-send composer approval for all managed plaintext body routes', () => {
  for (const phase of ['connecting', 'ready', 'disconnected'] as const) {
    assert.equal(requiresFlymeComposer(phase, '不应直接转发'), true);
    assert.equal(requiresFlymeComposer(phase, 'Guten Morgen', true), false);
    assert.equal(requiresFlymeComposer(phase, undefined), false);
    assert.equal(requiresFlymeComposer(phase, '  \n'), false);
  }
  assert.equal(requiresFlymeComposer('standalone', 'native forward'), false);
});
