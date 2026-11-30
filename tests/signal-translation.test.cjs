'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { test } = require('node:test');
const { TranslationQueue } = require('../src/translation-queue.cjs');
const { SignalTranslationSession, clearInactiveSignalCaches } = require('../src/signal-translation.cjs');

const translator = async ({ text, from, to }) => ({ text: [from, to, text].join(' ') });

test('自动消失的群消息不读取同文普通消息的译文，也不在内存或磁盘缓存结果', async t => {
  let serviceCalls = 0;
  const f = await fixture(t, { translate: async () => ({ text: '译文' + ++serviceCalls }) });
  const message = overrides => f.payload({ conversationType: 'group', text: 'public group sample', ...overrides });
  assert.equal((await f.session.request(message({ ephemeral: true }))).reason, 'group-disabled');
  f.setTranslation({ group: true });
  assert.equal((await f.session.request(message({}))).text, '译文1');
  for (const [isSelf, expected] of [[false, '译文2'], [true, '译文3'], [false, '译文4']]) {
    const result = await f.session.request(message({ isSelf, ephemeral: true }));
    assert.equal(result.cached, false);
    assert.equal(result.text, expected);
  }
  await f.session.close();
  const disk = await Promise.all((await fs.readdir(f.directory)).map(name => fs.readFile(path.join(f.directory, name), 'utf8')));
  assert.match(disk.join(''), /译文1/);
  assert.doesNotMatch(disk.join(''), /译文[234]/);
  const reopened = f.create();
  assert.equal((await reopened.request(message({}))).text, '译文1');
  assert.equal((await reopened.request(message({ ephemeral: true }))).text, '译文5');
  assert.equal(serviceCalls, 5);
});

test('自动消失标识仅接受群消息气泡显式 true，拒绝草稿、私聊和无效值', async t => {
  const f = await fixture(t);
  for (const input of [f.payload({ ephemeral: true }), f.outgoing({ ephemeral: true, conversationType: 'group' }),
    ...[null, false, 1, 'true'].map(ephemeral => f.payload({ ephemeral, conversationType: 'group' }))]) {
    await assert.rejects(f.session.request(input), /临时译文|未经授权/);
  }
  assert.equal(f.calls.length, 0);
});

test('来信纯链接、邮箱和无语言正文不占服务队列，含链接的正常句子仍翻译', async t => {
  const f = await fixture(t);
  for (const text of ['https://example.test/history?q=1', 'https://example.test/a\nhttps://example.test/b', 'person@example.test', '12345 🙂 !']) {
    assert.equal((await f.session.request(f.payload({ text }))).skipped, true);
  }
  assert.equal(f.calls.length, 0);
  assert.equal(f.queue.metrics().new.completed + f.queue.metrics().history.completed, 0);
  assert.equal((await f.session.request(f.payload({ text: 'Please read https://example.test/a' }))).text, 'auto zh Please read https://example.test/a');
  assert.equal(f.calls.length, 1);
});

test('明确相同源目标语言不请求服务，不用汉字或拉丁字母猜测自动语言', async t => {
  const f = await fixture(t);
  f.setTranslation({ from: 'zh', to: 'zh' });
  assert.equal((await f.session.request(f.payload({ text: '在做什么呢?' }))).skipped, true);
  assert.equal(f.calls.length, 0);
  f.setTranslation({ from: 'auto', to: 'zh' });
  await f.session.request(f.payload({ text: '何時' }));
  assert.equal(f.calls.length, 1);
});

test('服务原样返回的来信不生成重复译文，仍缓存结果避免再次请求', async t => {
  const f = await fixture(t, { translate: async ({ text }) => ({ text: '  ' + text + '  ' }) });
  const text = '在做什么呢?';
  assert.equal((await f.session.request(f.payload({ text }))).skipped, true);
  assert.equal((await f.session.request(f.payload({ text }))).skipped, true);
  assert.equal(f.calls.length, 1);
  await f.session.close();
  const reopened = f.create();
  assert.equal((await reopened.request(f.payload({ text }))).skipped, true);
  assert.equal(f.calls.length, 1, 'Persisted unchanged translations also remain hidden without another service call');
});

test('同文排队请求开始时复查新缓存，不重复执行已经完成的服务调用', async t => {
  const slow = deferred();
  const f = await fixture(t, { translate: ({ text }) => text === 'hello' ? slow.promise : Promise.resolve({ text: '你好' }) });
  const pending = Array.from({ length: 10 }, (_, index) => f.session.request(f.payload({ messageId: 'repeat-' + index })));
  const latest = f.session.request(f.payload({ messageId: 'latest', text: 'HI' }));
  assert.equal(f.calls.length, 2, 'The two already running requests keep their independent cancellation');
  slow.resolve({ text: '您好' });
  const results = await Promise.all(pending);
  assert.equal((await latest).text, '你好');
  assert.equal(f.calls.filter(call => call.input.text === 'hello').length, 2);
  assert.equal(results.filter(result => result.cached).length, 8);
});

test('已发送本人消息以对方语言翻译到我方语言，未缓存的英文直发气泡也调用服务', async t => {
  const f = await fixture(t, { translate: async () => ({ text: '你好，你最近怎么样？' }) });
  f.setTranslation({ from: 'fr', outgoingTo: 'en', to: 'zh' });
  f.setSelected(false);
  const result = await f.session.request(f.payload({ isSelf: true, text: 'Hi, how are you?' }));
  assert.deepEqual(result, { text: '你好，你最近怎么样？', revision: 1, cached: false });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].input.from, 'en');
  assert.equal(f.calls[0].input.to, 'zh');
  assert.equal(f.calls[0].subject.conversationId, 'peer-1');
});

test('本人气泡遵守接收、群组、历史和关闭发送翻译时的公共自动展示策略', async t => {
  const f = await fixture(t);
  const self = { isSelf: true, text: 'Hello there' };
  f.setTranslation({ incoming: false });
  assert.equal((await f.session.request(f.payload(self))).reason, 'incoming-disabled');
  f.setTranslation({ incoming: true });
  assert.equal((await f.session.request(f.payload({ ...self, conversationType: 'group' }))).reason, 'group-disabled');
  f.setTranslation({ outgoing: false });
  assert.equal((await f.session.request(f.payload(self))).reason, 'own-message');
  f.setTranslation({ outgoing: true });
  f.setSettings({ historyTranslation: false });
  const old = { ...self, sentAt: new Date().setHours(0, 0, 0, 0) - 1 };
  assert.equal((await f.session.request(f.payload(old))).reason, 'history-disabled');
  assert.equal(f.calls.length, 0);
  f.setSettings({ historyTranslation: true });
  assert.equal((await f.session.request(f.payload(old))).text, 'en zh Hello there');
  f.setTranslation({ outgoing: false });
  f.setSettings({ historyTranslation: false });
  assert.equal((await f.session.request(f.payload(old))).cached, true);
  f.setTranslation({ incoming: false });
  assert.equal((await f.session.request(f.payload(old))).reason, 'incoming-disabled');
  assert.equal(f.calls.length, 1);
});

test('本人消息缓存使用实际翻译语言和会话，重开后保留且不误用不同来信源语言', async t => {
  const f = await fixture(t);
  const text = 'Hello from a sent bubble';
  assert.equal((await f.session.request(f.payload({ text }))).text, 'auto zh ' + text);
  assert.equal((await f.session.request(f.payload({ text, isSelf: true }))).text, 'en zh ' + text);
  assert.equal((await f.session.request(f.payload({ text, isSelf: true }))).cached, true);
  assert.equal((await f.session.request(f.payload({ text, isSelf: true, conversationId: 'peer-2' }))).cached, false);
  assert.equal(f.calls.length, 3);
  await f.session.close();
  const reopened = f.create();
  assert.equal((await reopened.request(f.payload({ text, isSelf: true }))).cached, true);
  assert.equal(f.calls.length, 3);
});

test('旧 pauseTransFromSelf 配置不能绕过关闭发送翻译时的本人气泡策略', async t => {
  const f = await fixture(t);
  f.setSettings({ pauseTransFromSelf: false });
  const cached = { text: 'Previously translated own message', isSelf: true };
  await f.session.request(f.payload(cached));
  assert.equal(f.calls.length, 1);
  f.setTranslation({ outgoing: false });
  const response = await f.session.request(f.payload({ text: 'Uncached own message', isSelf: true }));
  assert.equal(response.reason, 'own-message');
  assert.equal((await f.session.request(f.payload(cached))).cached, true);
  assert.equal(f.calls.length, 1, 'disabled outgoing translation still displays an existing cached result locally');
});

test('本人表情链接与同语言不请求服务，服务原样返回不重复显示', async t => {
  const f = await fixture(t, { translate: async ({ text }) => ({ text }) });
  for (const text of ['😂', '12345 !', 'https://example.test/message']) {
    assert.equal((await f.session.request(f.payload({ text, isSelf: true }))).reason, 'non-linguistic-text');
  }
  f.setTranslation({ outgoingTo: 'zh' });
  assert.equal((await f.session.request(f.payload({ text: '你好', isSelf: true }))).reason, 'same-language');
  assert.equal(f.calls.length, 0);
  f.setTranslation({ outgoingTo: 'en' });
  assert.equal((await f.session.request(f.payload({ text: 'Already same', isSelf: true }))).reason, 'unchanged');
  assert.equal((await f.session.request(f.payload({ text: 'Already same', isSelf: true }))).reason, 'unchanged');
  assert.equal(f.calls.length, 1);
});

test('未确认发送的翻译预览不写缓存，匹配英文的已发记录仍按真实气泡翻译', async t => {
  const f = await fixture(t, { translate: async ({ from }) => ({ text: from === 'zh' ? 'Same English' : '实际气泡的中文翻译' }) });
  await f.session.request(f.outgoing({ text: '未确认发送的私密原稿' }));
  await f.session.close();
  for (const name of await fs.readdir(f.directory)) {
    const disk = await fs.readFile(path.join(f.directory, name), 'utf8');
    assert.doesNotMatch(disk, /未确认发送的私密原稿|Same English/);
  }
  const reopened = f.create();
  assert.equal((await reopened.request(f.payload({ text: 'Same English', isSelf: true }))).text, '实际气泡的中文翻译');
  assert.equal(f.calls.length, 2);
});

test('本人气泡慢翻译随配置失效，失败不会伪造原文译文或影响发送路径', async t => {
  const slow = deferred();
  const f = await fixture(t, { translate: () => slow.promise });
  const pending = f.session.request(f.payload({ text: 'Sent before configuration changed', isSelf: true }));
  const cancelled = assert.rejects(pending, /配置/);
  assert.equal(f.calls.length, 1);
  f.session.configure();
  await cancelled;
  assert.equal(f.calls[0].input.signal.aborted, true);
  slow.resolve({ text: '过期结果' });
  const failed = await fixture(t, { translate: async () => { throw new Error('public service failure'); } });
  await assert.rejects(failed.session.request(failed.payload({ text: 'Sent earlier', isSelf: true })), /public service failure/);
  assert.equal(failed.calls.length, 1);
});

test('实时新来信优先于当日已有文字和本人回译，不抢占已开始的两槽', async t => {
  const started = new Date().setHours(12, 0, 0, 0);
  let now = started;
  t.mock.method(Date, 'now', () => now);
  const operations = new Map();
  const f = await fixture(t, { translate: ({ text }) => {
    const operation = deferred();
    operations.set(text, operation);
    return operation.promise;
  } });
  f.session.changeConversation('peer-1');
  now += 1000;
  const drafts = [
    { text: 'self-active-1', isSelf: true },
    { text: 'self-active-2', isSelf: true },
    { text: 'self-waiting', isSelf: true },
    { text: 'today-existing', sentAt: started - 1000 },
    { text: 'live-incoming', sentAt: now },
  ];
  const pending = drafts.map(draft => f.session.request(f.payload(draft)));
  const settled = Promise.all(pending);
  settled.catch(() => {});
  assert.deepEqual([...operations.keys()], ['self-active-1', 'self-active-2']);
  operations.get('self-active-1').resolve({ text: '已发送气泡译文一' });
  await pending[0];
  assert.deepEqual([...operations.keys()], ['self-active-1', 'self-active-2', 'live-incoming']);
  operations.get('live-incoming').resolve({ text: '实时来信译文' });
  await pending[4];
  operations.get('self-active-2').resolve({ text: '已发送气泡译文二' });
  await pending[1];
  operations.get('self-waiting').resolve({ text: '本人排队译文' });
  operations.get('today-existing').resolve({ text: '今日已有文字译文' });
  assert.equal((await settled).length, 5);
  assert.equal(f.queue.metrics().new.completed, 1);
  assert.equal(f.queue.metrics().history.completed, 4);
});

test('优先级边界不改变历史开关，迟到投递与未来时间仍保守排队翻译', async t => {
  const started = new Date().setHours(12, 0, 0, 0);
  let now = started;
  t.mock.method(Date, 'now', () => now);
  const f = await fixture(t);
  f.session.changeConversation('peer-1');
  f.setSettings({ historyTranslation: false });
  now += 1000;
  for (const [text, sentAt, isSelf] of [
    ['Delayed today message', started - 1000, false],
    ['At opening boundary', started, false],
    ['Future clock message', now + 60000, false],
    ['Newly sent self message', now, true],
    ['Live peer message', now, false],
  ]) {
    assert.equal((await f.session.request(f.payload({ text, sentAt, isSelf }))).cached, false);
  }
  assert.equal(f.calls.length, 5, 'Priority alone must not suppress delayed same-day messages');
  assert.equal(f.queue.metrics().new.completed, 1);
  assert.equal(f.queue.metrics().history.completed, 4);
  const yesterday = new Date().setHours(0, 0, 0, 0) - 1;
  assert.equal((await f.session.request(f.payload({ text: 'Previous day', sentAt: yesterday }))).reason, 'history-disabled');
  const before = f.calls.length;
  assert.equal((await f.session.request(f.payload({ text: 'Delayed today message', sentAt: started - 1000 }))).cached, true);
  assert.equal(f.calls.length, before);
});

test('切入群聊时，账号启动后积压的消息让位于真正的新来信', async t => {
  const started = new Date().setHours(12, 0, 0, 0);
  let now = started;
  t.mock.method(Date, 'now', () => now);
  const operations = new Map();
  const f = await fixture(t, { translate: ({ text }) => {
    const operation = deferred();
    operations.set(text, operation);
    return operation.promise;
  } });
  f.setTranslation({ group: true });
  now += 60000;
  f.session.changeConversation('group-a');
  const request = (text, sentAt) => f.session.request(f.payload({
    text, sentAt, messageId: text, conversationId: 'group-a', conversationType: 'group'
  }));
  const backlog = Array.from({ length: 6 }, (_, index) => 'group backlog ' + index);
  const pending = backlog.map(text => request(text, now - 5000));
  now += 1000;
  const live = 'live group arrival';
  f.session.changeConversation('group-a'); // A later title report still describes the same open conversation.
  pending.push(request(live, now));
  const settled = Promise.all(pending);
  settled.catch(() => {});
  assert.deepEqual([...operations.keys()], backlog.slice(0, 2));
  operations.get(backlog[0]).resolve({ text: '第一条' });
  await pending[0];
  assert.deepEqual([...operations.keys()], [...backlog.slice(0, 2), live]);
  operations.get(live).resolve({ text: '新来信译文' });
  await pending[6];
  for (let index = 1; index < backlog.length; index++) {
    operations.get(backlog[index]).resolve({ text: '译文' });
    await pending[index];
  }
  await settled;
  assert.equal(f.queue.metrics().new.completed, 1);
  assert.equal(f.queue.metrics().history.completed, 6);
});

test('切走再回到原会话，切走期间送达的消息按积压处理', async t => {
  let now = new Date().setHours(12, 0, 0, 0);
  t.mock.method(Date, 'now', () => now);
  const f = await fixture(t);
  f.session.changeConversation('peer-1');
  now += 1000;
  await f.session.request(f.payload({ text: 'Live before leaving' }));
  f.session.changeConversation('peer-2');
  now += 1000;
  const away = now;
  await f.session.request(f.payload({ text: 'Late mount of first chat' }));
  now += 1000;
  f.session.changeConversation('peer-1');
  await f.session.request(f.payload({ text: 'Received while away', sentAt: away }));
  now += 1000;
  await f.session.request(f.payload({ text: 'Live after return' }));
  assert.equal(f.queue.metrics().new.completed, 2);
  assert.equal(f.queue.metrics().history.completed, 2);
});

test('global clear removes closed-account caches, preserves active owners and ignores unrelated files', async t => {
  const f = await fixture(t);
  await f.session.request(f.payload());
  const closed = f.create({ accountId: 'closed-account' });
  await closed.request(f.payload());
  await closed.close();
  const corrupt = path.join(f.directory, 'signal-translation-' + 'f'.repeat(64) + '.json');
  const unrelated = path.join(f.directory, 'state.json');
  await fs.writeFile(corrupt, '{broken');
  await fs.writeFile(unrelated, 'preserved');
  await clearInactiveSignalCaches(f.directory);
  assert.equal(await fs.readFile(unrelated, 'utf8'), 'preserved');
  assert.deepEqual(JSON.parse(await fs.readFile(corrupt, 'utf8')), {});
  const files = (await fs.readdir(f.directory)).filter(name => /^signal-translation-/.test(name));
  for (const file of files) assert.deepEqual(JSON.parse(await fs.readFile(path.join(f.directory, file), 'utf8')), {});
  const before = f.calls.length;
  assert.equal((await f.session.request(f.payload())).cached, true);
  assert.equal(f.calls.length, before);
});

test('global clear rejects linked cache paths before clearing any owned file', async t => {
  const f = await fixture(t);
  const owned = path.join(f.directory, 'signal-translation-' + 'a'.repeat(64) + '.json');
  const target = path.join(f.directory, 'protected.txt');
  const linked = path.join(f.directory, 'signal-translation-' + 'b'.repeat(64) + '.json');
  await fs.writeFile(owned, '{"en->zh":{"k":"v"}}');
  await fs.writeFile(target, 'protected');
  await fs.link(target, linked);
  await assert.rejects(clearInactiveSignalCaches(f.directory), /链接|异常/);
  assert.equal(await fs.readFile(target, 'utf8'), 'protected');
  assert.deepEqual(JSON.parse(await fs.readFile(owned, 'utf8')), { 'en->zh': { k: 'v' } });
});

async function fixture(t, options = {}) {
  const output = path.resolve(__dirname, '../output');
  await fs.mkdir(output, { recursive: true });
  const directory = await fs.mkdtemp(path.join(output, 'signal-translation-test-'));
  const queue = new TranslationQueue();
  const sessions = [];
  let translation = {
    incoming: true, outgoing: true, group: false, prohibitChinese: true,
    from: 'auto', to: 'zh', outgoingTo: 'en', fontSize: 16, fontColor: '#18a058'
  };
  let settings = { historyTranslation: true, removeEndpoint: true };
  let service = 'mock-endpoint-and-private-credential';
  let selected = true;
  let sequence = 0;
  const calls = [];
  const create = (overrides = {}) => {
    const session = new SignalTranslationSession({
      accountId: 'account-1',
      queue,
      cacheDirectory: directory,
      getTranslation: () => translation,
      getServiceIdentity: () => service,
      getSettings: () => settings,
      isSelected: () => selected,
      translate: (input, subject) => {
        calls.push({ input, subject });
        return (options.translate ?? translator)(input, subject);
      },
      ...overrides
    });
    sessions.push(session);
    return session;
  };
  t.after(async () => {
    await Promise.allSettled(sessions.map(session => session.close()));
    queue.close();
    await fs.rm(directory, { recursive: true, force: true });
  });
  const payload = (overrides = {}) => ({
    requestId: String(++sequence), revision: 1, direction: 'incoming',
    conversationId: 'peer-1', conversationType: 'private', text: 'hello',
    messageId: 'message-1', sentAt: Date.now(), isSelf: false, ...overrides
  });
  const outgoing = (overrides = {}) => {
    const { messageId, sentAt, isSelf, ...draft } = payload();
    return { ...draft, direction: 'outgoing', text: '原稿', ...overrides };
  };
  return {
    directory, queue, calls, create, payload, outgoing, session: create(),
    setTranslation: change => { translation = { ...translation, ...change }; },
    setSettings: change => { settings = { ...settings, ...change }; },
    setService: value => { service = value; },
    setSelected: value => { selected = value; }
  };
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('公开配置只暴露文字策略，翻译方向及取消信号使用已绑定会话', async t => {
  const f = await fixture(t, { translate: async ({ from, to }) => ({ text: from + ' ' + to }) });
  f.setTranslation({ endpoint: 'private-endpoint', apiKey: 'private-key' });
  const config = f.session.configuration('peer-1');
  assert.equal(config.revision, 1);
  assert.equal(config.translation.outgoingTo, 'en');
  assert.equal(config.historyTranslation, true);
  assert.doesNotMatch(JSON.stringify(config), /private-|credential/);
  assert.deepEqual(await f.session.request(f.payload()), { text: 'auto zh', revision: 1, cached: false });
  assert.deepEqual(await f.session.request(f.outgoing()), { text: 'zh en', revision: 1, cached: false });
  for (const { input, subject } of f.calls) {
    assert.equal(subject.conversationId, 'peer-1');
    assert.equal(input.signal instanceof AbortSignal, true);
    assert.equal(Object.keys(input).includes('signal'), false);
  }
});

test('异常身份、会话、消息时间或正文在服务调用前拒绝', async t => {
  const f = await fixture(t);
  for (const invalid of [
    { accountId: 'another-account' }, { requestId: '' }, { requestId: 'a'.repeat(161) },
    { revision: 2 }, { revision: '1' }, { conversationId: 'constructor' },
    { conversationId: 'a\0b' }, { conversationType: 'unknown' }, { direction: 'send' },
    { text: ' '.repeat(3) }, { text: 'a'.repeat(12001) }, { messageId: '' },
    { sentAt: '1' }, { isSelf: null }
  ]) await assert.rejects(f.session.request(f.payload(invalid)));
  await assert.rejects(f.session.request(f.outgoing({ messageId: 'unexpected' })));
  assert.equal(f.calls.length, 0);
});

test('后台只允许来信，群组与翻译总开关不能由缓存绕过', async t => {
  const f = await fixture(t);
  f.setSelected(false);
  await assert.rejects(f.session.request(f.outgoing()), /选中/);
  assert.equal((await f.session.request(f.payload())).text, 'auto zh hello');
  f.setTranslation({ group: true });
  f.session.configure();
  assert.equal((await f.session.request(f.payload({ revision: 2, conversationType: 'group' }))).cached, true);
  f.setTranslation({ group: false });
  f.session.configure();
  assert.equal((await f.session.request(f.payload({ revision: 3, conversationType: 'group' }))).skipped, true);
  f.setTranslation({ incoming: false });
  f.session.configure();
  assert.equal((await f.session.request(f.payload({ revision: 4 }))).skipped, true);
  assert.equal(f.calls.length, 1);
});

test('历史开关以本地午夜为分界，缓存可展示', async t => {
  const f = await fixture(t);
  const today = new Date().setHours(0, 0, 0, 0);
  await f.session.request(f.payload());
  f.setSettings({ historyTranslation: false });
  f.session.configure();
  const old = { revision: 2, sentAt: today - 1 };
  assert.equal((await f.session.request(f.payload({ ...old, text: 'old' }))).skipped, true);
  assert.equal((await f.session.request(f.payload(old))).cached, true);
  assert.equal((await f.session.request(f.payload({ revision: 2, sentAt: today, text: 'today' }))).text, 'auto zh today');
  assert.equal(f.calls.length, 2);
});

test('缓存按账号、聊天、服务及格式隔离并可在重启后恢复，磁盘键不泄露原文和服务身份', async t => {
  const f = await fixture(t);
  const draft = f.payload({ text: 'private-message-body' });
  const sourceText = { text: draft.text };
  assert.equal((await f.session.request(draft)).cached, false);
  assert.equal((await f.session.request(f.payload(sourceText))).cached, true);
  assert.equal((await f.session.request(f.payload({ ...sourceText, conversationId: 'peer-2' }))).cached, false);
  const other = f.create({ accountId: 'account-2' });
  assert.equal((await other.request(f.payload(sourceText))).cached, false);
  f.setService('different-model');
  f.session.configure();
  assert.equal((await f.session.request(f.payload({ ...sourceText, revision: 2 }))).cached, false);
  f.setSettings({ removeEndpoint: false });
  f.session.configure();
  assert.equal((await f.session.request(f.payload({ ...sourceText, revision: 3 }))).cached, false);
  await f.session.close();
  await other.close();
  const files = await fs.readdir(f.directory);
  assert.equal(files.length, 2);
  for (const file of files) {
    const disk = JSON.parse(await fs.readFile(path.join(f.directory, file), 'utf8'));
    for (const entries of Object.values(disk)) {
      assert.ok(Object.keys(entries).length > 0);
      for (const key of Object.keys(entries)) assert.match(key, /^[a-f0-9]{64}$/);
    }
  }
  const reopened = f.create();
  assert.equal((await reopened.request(f.payload(sourceText))).cached, true);
  assert.equal(f.calls.length, 5);
});

test('同一缓存文件只允许一个活会话持有并可在关闭后重开', async t => {
  const f = await fixture(t);
  assert.throws(() => f.create(), /缓存.*使用/);
  await f.session.close();
  const reopened = f.create();
  assert.equal((await reopened.request(f.payload())).text, 'auto zh hello');
});

test('配置变更拒绝慢回包及过期请求，旧译文不写缓存', async t => {
  const slow = deferred();
  let count = 0;
  const f = await fixture(t, {
    translate: async input => ++count === 1 ? slow.promise : translator(input)
  });
  const old = f.session.request(f.payload());
  const cancelled = assert.rejects(old, /配置/);
  assert.equal(f.calls.length, 1);
  f.session.configure();
  await cancelled;
  assert.equal(f.calls[0].input.signal.aborted, true);
  await assert.rejects(f.session.request(f.payload()), /配置/);
  slow.resolve({ text: 'late' });
  assert.deepEqual(await f.session.request(f.payload({ revision: 2 })), { text: 'auto zh hello', revision: 2, cached: false });
});

test('切换账号取消慢发送并保留后台来信，即使切回来旧发送仍不交付', async t => {
  const incoming = deferred();
  const outgoing = deferred();
  const f = await fixture(t, {
    translate: ({ from }) => from === 'auto' ? incoming.promise : outgoing.promise
  });
  const send = f.session.request(f.outgoing());
  const receive = f.session.request(f.payload());
  const cancelled = assert.rejects(send, /切换/);
  f.setSelected(false);
  f.session.deactivate();
  f.setSelected(true);
  await cancelled;
  outgoing.resolve({ text: 'late' });
  incoming.resolve({ text: 'received' });
  assert.equal((await receive).text, 'received');
});

test('重复在途 ID 明确拒绝，显式取消立即释放共享 outgoing 队列槽', async t => {
  const slow = deferred();
  const f = await fixture(t, { translate: input => input.text === '原稿' ? slow.promise : translator({ ...input, text: 'ready' }) });
  const first = f.outgoing();
  const old = f.session.request(first);
  const cancelled = assert.rejects(old, /取消/);
  await assert.rejects(f.session.request(first), /请求.*已存在/);
  const next = f.session.request(f.outgoing({ text: 'second' }));
  assert.equal(f.calls.length, 1);
  f.session.cancel(first.requestId);
  await cancelled;
  assert.equal((await next).text, 'zh en ready');
  slow.resolve({ text: 'late' });
});

test('已接受并进入缓存的译文不再报告为可取消', async t => {
  const f = await fixture(t);
  const request = f.payload();
  const cancellation = deferred();
  const queue = new TranslationQueue({ onChange: owner => {
    if (queue.active(owner)) return;
    queueMicrotask(() => queueMicrotask(() => cancellation.resolve(session.cancel(request.requestId))));
  } });
  t.after(() => queue.close());
  const session = f.create({ accountId: 'account-2', queue });
  assert.equal((await session.request(request)).text, 'auto zh hello');
  assert.equal(await cancellation.promise, false);
  assert.equal((await session.request(f.payload())).cached, true);
});

test('清缓存取消慢结果并清除已保存译文，保留配置代次', async t => {
  const slow = deferred();
  let count = 0;
  const f = await fixture(t, { translate: input => ++count === 2 ? slow.promise : translator(input) });
  await f.session.request(f.payload({ text: 'cached' }));
  await f.session.close();
  const session = f.create();
  const revision = session.configure();
  const request = overrides => session.request(f.payload({ ...overrides, revision }));
  assert.equal((await request({ text: 'cached' })).cached, true);
  const old = request({ text: 'slow' });
  const cancelled = assert.rejects(old, /清除/);
  const clear = session.clearCache();
  await assert.rejects(request({ text: 'during-clear' }), /正在清除/);
  slow.resolve({ text: 'late' });
  await cancelled;
  await clear;
  assert.equal(session.configuration('peer-1').revision, revision);
  await session.close();
  const reopened = f.create();
  assert.equal((await reopened.request(f.payload({ text: 'cached' }))).cached, false);
  assert.equal((await reopened.request(f.payload({ text: 'slow' }))).cached, false);
});

test('关闭取消慢结果并拒绝旧连接，其他会话继续使用共享队列', async t => {
  const slow = deferred();
  let count = 0;
  const f = await fixture(t, { translate: input => ++count === 1 ? slow.promise : translator(input) });
  const old = f.session.request(f.payload());
  const cancelled = assert.rejects(old, /关闭/);
  await f.session.close();
  await cancelled;
  slow.resolve({ text: 'late' });
  await assert.rejects(f.session.request(f.payload()), /关闭/);
  const other = f.create({ accountId: 'account-2' });
  assert.equal((await other.request(f.payload())).text, 'auto zh hello');
  const reopened = f.create();
  assert.equal((await reopened.request(f.payload())).cached, false);
});

test('服务失败、无效译文和禁汉字均明确拒绝，停用翻译后禁汉字仍生效', async t => {
  const f = await fixture(t, { translate: async ({ text }) => {
    if (text === 'failure') throw new Error('service failure');
    if (text === 'invalid') return { text: '   ' };
    if (text === 'oversize') return { text: 'a'.repeat(100001) };
    return { text: '译文' };
  } });
  await assert.rejects(f.session.request(f.outgoing({ text: 'failure' })), /service failure/);
  await assert.rejects(f.session.request(f.outgoing({ text: 'invalid' })), /有效/);
  await assert.rejects(f.session.request(f.outgoing({ text: 'oversize' })), /有效/);
  await assert.rejects(f.session.request(f.outgoing()), /汉字/);
  f.setTranslation({ outgoing: false });
  f.session.configure();
  await assert.rejects(f.session.request(f.outgoing({ revision: 2 })), /汉字/);
  assert.equal((await f.session.request(f.outgoing({ revision: 2, text: 'hello' }))).skipped, true);
  assert.equal(f.calls.length, 4);
});

test('刷盘失败通过状态回调和 close 暴露，保持原文件', async t => {
  const f = await fixture(t);
  const badDirectory = path.join(f.directory, 'ordinary-file');
  const errors = [];
  const session = f.create({ accountId: 'account-2', cacheDirectory: badDirectory, onCacheState: error => errors.push(error) });
  // Simulate the directory becoming unusable after successful construction.
  await fs.writeFile(badDirectory, 'keep');
  assert.equal((await session.request(f.payload())).text, 'auto zh hello');
  await assert.rejects(session.close(), /缓存保存失败/);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /缓存保存失败/);
  assert.equal(await fs.readFile(badDirectory, 'utf8'), 'keep');
});
