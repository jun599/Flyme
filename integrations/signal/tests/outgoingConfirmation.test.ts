// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { OutgoingConfirmation } from '../overlay/ts/flyme/OutgoingConfirmation.std.ts';

describe('Flyme Signal outgoing confirmation', () => {
  const editor = {};

  it('waits for translation, then consumes the approved editor version once', () => {
    const gate = new OutgoingConfirmation();
    const scope = {};
    const original = { scope, editor, version: 1, text: 'hello' };
    const translated = { scope, editor, version: 2, text: 'hallo' };
    const first = gate.submit(original);
    assert.equal(first.kind, 'translate');
    if (first.kind !== 'translate') throw new Error('Expected translation');
    assert.deepEqual(gate.submit(original), { kind: 'pending' });
    assert.equal(
      gate.complete(first, original, () => translated),
      true
    );
    assert.deepEqual(gate.submit(translated), { kind: 'confirmed' });
    assert.equal(gate.submit(translated).kind, 'translate');
  });

  it('does not fill an edited draft that was undone or an old conversation', () => {
    for (const change of ['revision', 'scope'] as const) {
      const gate = new OutgoingConfirmation();
      const original = { scope: {}, editor, version: 1, text: 'same' };
      const first = gate.submit(original);
      if (first.kind !== 'translate') throw new Error('Expected translation');
      const current =
        change === 'revision'
          ? { ...original, version: 3 }
          : { ...original, scope: {} };
      assert.equal(
        gate.complete(first, current, () => {
          assert.fail('A late translation would have overwritten the draft');
        }),
        false
      );
      assert.equal(gate.submit(current).kind, 'translate');
    }
  });

  it('does not permit an obsolete configuration or selection to confirm', () => {
    const gate = new OutgoingConfirmation();
    const original = { scope: {}, editor, version: 1, text: 'hello' };
    const translated = { ...original, version: 2, text: 'hallo' };
    const first = gate.submit(original);
    if (first.kind !== 'translate') throw new Error('Expected translation');
    assert.equal(
      gate.complete(first, original, () => translated),
      true
    );
    const newScope = { ...translated, scope: {} };
    assert.equal(gate.submit(newScope).kind, 'translate');
  });

  it('cancels a pending request on invalidation and rejects its late result', () => {
    const gate = new OutgoingConfirmation();
    const original = { scope: {}, editor, version: 1, text: 'hello' };
    const first = gate.submit(original);
    if (first.kind !== 'translate') throw new Error('Expected translation');
    gate.invalidate();
    assert.equal(first.controller.signal.aborted, true);
    assert.equal(
      gate.complete(first, original, () => {
        assert.fail('A canceled request would have overwritten the draft');
      }),
      false
    );
    assert.equal(gate.submit(original).kind, 'translate');
  });

  it('requires a new action after translation failure', () => {
    const gate = new OutgoingConfirmation();
    const original = { scope: {}, editor, version: 1, text: 'hello' };
    const first = gate.submit(original);
    if (first.kind !== 'translate') throw new Error('Expected translation');
    assert.equal(gate.fail(first), true);
    assert.equal(gate.submit(original).kind, 'translate');
    assert.equal(gate.fail(first), false);
  });

  it('does not confirm in a replacement editor with identical text and version', () => {
    const gate = new OutgoingConfirmation();
    const original = { scope: {}, editor, version: 1, text: 'hello' };
    const translated = { ...original, version: 2, text: 'hallo' };
    const first = gate.submit(original);
    if (first.kind !== 'translate') throw new Error('Expected translation');
    assert.equal(
      gate.complete(first, original, () => translated),
      true
    );
    assert.equal(gate.submit({ ...translated, editor: {} }).kind, 'translate');
  });
});
