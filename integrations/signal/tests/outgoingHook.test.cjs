// SPDX-License-Identifier: AGPL-3.0-only

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const { test } = require('node:test');
const { OutgoingConfirmation } = require('../overlay/ts/flyme/OutgoingConfirmation.std.ts');

const hookSource = stripTypeScriptTypes(fs.readFileSync(path.join(__dirname,
  '../overlay/ts/flyme/useFlymeOutgoing.dom.ts'), 'utf8'))
  .replace(/^import\s[\s\S]*?;\r?$/gm, '')
  .replace(/^export /gm, '');

function fixture(options = {}) {
  // Exercise the production hook without mounting a window. State and layout
  // effects retain React's render/dependency semantics; Quill's submit latch is
  // represented below so one accepted gesture cannot submit twice.
  const slots = [];
  const changes = [];
  let cursor = 0;
  let view;
  let scope = {};
  let current = true;
  let version = 1;
  let text = options.text ?? '原稿';
  let canSend = true;
  let sends = 0;
  const identity = {};
  const requests = [];
  const input = { current: {
    getDraftSnapshot: () => ({ identity, version, text }),
    setContents(value) {
      text = value;
      version++;
      view.clearDraftConfirmation();
    },
  } };
  const client = {
    view: { phase: 'ready', active: true },
    config: { revision: 1, translation: {
      outgoing: true, group: true, prohibitChinese: true,
      to: 'zh', outgoingTo: 'en', ...options.translation,
    } },
    conversationType: 'private',
    isCurrent: () => current,
    translate(input, signal) {
      return new Promise((resolve, reject) => requests.push({ input, signal, resolve, reject }));
    },
  };
  const context = vm.createContext({
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { value: typeof initial === 'function' ? initial() : initial };
      return [slots[index].value, value => { slots[index].value = value; changes.push(value); }];
    },
    useRef(initial) {
      const index = cursor++;
      return slots[index] ??= { current: initial };
    },
    useLayoutEffect(effect, dependencies) {
      const index = cursor++;
      const old = slots[index];
      if (!old || dependencies.some((value, i) => value !== old.dependencies[i])) {
        old?.cleanup?.();
        slots[index] = { dependencies, cleanup: effect() };
      }
    },
    OutgoingConfirmation,
    bypassOutgoingTranslation: (...args) => require('../overlay/ts/flyme/OutgoingTextPolicy.std.ts').bypassOutgoingTranslation(...args),
    flymeMessage: (_locale, zh) => zh,
    maxTranslationLength: 12000,
    MAX_PLAINTEXT_BODY_ATTACHMENT_BYTE_LENGTH: 100000,
    TextEncoder,
  });
  const hook = vm.runInContext(hookSource + '\nuseFlymeOutgoing', context);
  const render = () => {
    cursor = 0;
    view = hook(client, 'peer-1', scope, input, value => value.includes('RECOVERY'), 'zh-CN');
    return view;
  };
  render();
  return {
    client, requests, changes, render,
    get text() { return text; },
    get sends() { return sends; },
    submit(ranges = [], plain = true) {
      if (!canSend) return false;
      canSend = false;
      const allowed = view.allowSubmit(text, ranges, plain);
      if (allowed) sends++; else canSend = true;
      render();
      return allowed;
    },
    edit(value) {
      text = value;
      version++;
      view.clearDraftConfirmation();
      render();
    },
    reconfigure(change) {
      client.config = { revision: client.config.revision + 1,
        translation: { ...client.config.translation, ...change } };
      scope = {};
      render();
    },
    deactivate() { current = false; scope = {}; render(); },
    message: () => render().message,
  };
}

const tick = () => new Promise(resolve => setImmediate(resolve));

test('Signal non-linguistic and configured Chinese-to-English Latin drafts send once before any pending status', () => {
  for (const text of ['😂', '👩🏽‍💻❤️🇨🇳', '!? + 12345', 'https://example.test/a?q=1',
    'person@example.test', 'hi', 'Hello! How are you doing today?', "I'm fine, thanks!", 'Hi 😂']) {
    const f = fixture({ text });
    assert.equal(f.submit(), true, text);
    assert.equal(f.submit(), false, 'Official submit latch prevents repeat: ' + text);
    assert.equal(f.sends, 1);
    assert.equal(f.requests.length, 0);
    assert.equal(f.message(), null);
    assert.equal(f.changes.some(change => change?.value === 'pending'), false);
  }
});

test('Latin shortcut is a Chinese-to-English configuration rule, not automatic language detection', () => {
  for (const translation of [{ to: 'auto' }, { to: 'fr' }, { to: 'es' }, { outgoingTo: 'fr' }]) {
    const f = fixture({ text: 'bonjour', translation });
    assert.equal(f.submit(), false);
    assert.equal(f.requests.length, 1);
    assert.match(f.message(), /正在翻译/);
  }
  for (const text of ['hi 你好', 'Привет', 'مرحبا', 'こんにちは']) {
    const f = fixture({ text });
    assert.equal(f.submit(), false, text);
    assert.equal(f.requests.length, 1);
  }
  const regional = fixture({ text: 'How are you?', translation: { to: 'zh-CN', outgoingTo: 'en-US' } });
  assert.equal(regional.submit(), true);
  for (const text of ['😂', 'https://example.test/a', '12345']) {
    const f = fixture({ text, translation: { to: 'auto', outgoingTo: 'fr' } });
    assert.equal(f.submit(), true);
    assert.equal(f.requests.length, 0);
  }
});

test('direct drafts still require active current settings and preserve group, complex, formatting and Han guards', () => {
  for (const change of ['inactive', 'stale', 'disconnected', 'group']) {
    const f = fixture({ text: '😂' });
    if (change === 'inactive') f.client.view.active = false;
    if (change === 'stale') f.deactivate();
    if (change === 'disconnected') f.client.view.phase = 'disconnected';
    if (change === 'group') { f.client.conversationType = 'group'; f.client.config.translation.group = false; }
    assert.equal(f.submit(), false, change);
    assert.equal(f.requests.length, 0);
  }
  const complex = fixture({ text: 'hi' });
  assert.equal(complex.submit([], false), false);
  const formatted = fixture({ text: 'hi' });
  assert.equal(formatted.submit([{ start: 0, length: 2 }]), false);
  const key = fixture({ text: 'RECOVERY' });
  assert.equal(key.submit(), false);
  const hanUrl = fixture({ text: 'https://example.test/中文' });
  assert.equal(hanUrl.submit(), false);
  assert.match(hanUrl.message(), /汉字/);
  assert.equal(hanUrl.requests.length, 0);
});

test('mixed draft still requires translation preview and a second gesture, never an automatic send', async () => {
  const f = fixture({ text: 'hi 你好' });
  assert.equal(f.submit(), false);
  assert.equal(f.submit(), false);
  assert.equal(f.requests.length, 1);
  f.requests[0].resolve({ text: 'Hi hello', revision: 1, cached: false });
  await tick();
  assert.equal(f.sends, 0);
  assert.equal(f.text, 'Hi hello');
  assert.match(f.message(), /再次发送/);
  assert.equal(f.submit(), true);
  assert.equal(f.submit(), false);
  assert.equal(f.sends, 1);
});

test('editing a pending draft immediately cancels and clears status; its late response cannot overwrite emoji', async () => {
  const f = fixture();
  f.submit();
  assert.match(f.message(), /正在翻译/);
  f.edit('😂');
  assert.equal(f.requests[0].signal.aborted, true);
  assert.equal(f.message(), null);
  f.requests[0].resolve({ text: 'late', revision: 1, cached: false });
  await tick();
  assert.equal(f.text, '😂');
  assert.equal(f.message(), null);
  assert.equal(f.submit(), true);
  assert.equal(f.requests.length, 1);
});

test('configuration or account changes revoke pending work; failures and prohibited translated Han never send', async () => {
  for (const change of ['configuration', 'account']) {
    const f = fixture();
    f.submit();
    if (change === 'configuration') f.reconfigure({ outgoingTo: 'fr' });
    else f.deactivate();
    assert.equal(f.requests[0].signal.aborted, true);
    f.requests[0].resolve({ text: 'old', revision: 1, cached: false });
    await tick();
    assert.equal(f.text, '原稿');
    assert.equal(f.sends, 0);
    assert.equal(f.message(), null);
  }
  for (const result of [new Error('service unavailable'), { skipped: true, reason: 'disabled', revision: 1 },
    { text: '仍有汉字', revision: 1, cached: false }, { text: 'obsolete', revision: 2, cached: false }]) {
    const f = fixture();
    f.submit();
    if (result instanceof Error) f.requests[0].reject(result); else f.requests[0].resolve(result);
    await tick();
    assert.equal(f.text, '原稿');
    assert.equal(f.sends, 0);
    assert.doesNotMatch(f.message(), /正在翻译|再次发送/);
  }
});
