'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), { performance } = require('node:perf_hooks');
const source = fs.readFileSync(require.resolve('../src/chat-preload.cjs'), 'utf8');
const reader = source.slice(source.indexOf('function readWhatsAppUnreadInMainWorld('), source.indexOf('function readTelegramUnreadInMainWorld('));
const filter = source.slice(source.indexOf('function mutationNeedsScan('), source.indexOf('function start()', source.indexOf('function mutationNeedsScan(')));
const plain = value => JSON.parse(JSON.stringify(value));

function unreadFixture({ count = 3, events = true } = {}) {
  const scope = vm.createContext({ count, events });
  vm.runInContext(`
    let now = 10000, visits = 0;
    const listeners = new Map(), pageListeners = new Map();
    function makeCollection(models) {
      const handlers = new Map();
      return { _models: models, handlers,
        ...(events ? {
          on(name, callback) { const list = handlers.get(name) || new Set(); list.add(callback); handlers.set(name, list); },
          off(name, callback) { handlers.get(name)?.delete(callback); }
        } : {})
      };
    }
    function makeChat(value = 1) {
      const chat = { __x_archive: false, __x_mute: { expiration: 0 }, __x_unreadCount: value };
      for (const key of ['body', 'name', 'contact', 'msgs', 'id']) Object.defineProperty(chat, key, { get() { throw Error('Private metadata read: ' + key); } });
      return chat;
    }
    let collection = makeCollection(Array.from({ length: count }, () => makeChat())), allCollections = [collection];
    let getters = { getShouldAppearInList(chat) { visits++; return chat.excluded !== true; } };
    let modulesReady = true;
    const window = {
      require(name) { if (!modulesReady) throw Error('Module loading'); return name === 'WAWebChatCollection' ? { ChatCollection: collection } : getters; },
      addEventListener(name, callback) { const values = pageListeners.get(name) || new Set(); values.add(callback); pageListeners.set(name, values); },
      removeEventListener(name, callback) { pageListeners.get(name)?.delete(callback); }
    };
    const location = { origin: 'https://web.whatsapp.com' };
    Date.now = () => now;
    function emit(name, model) { for (const callback of collection.handlers.get(name) || []) callback(model); }
    function listenerCount() { return allCollections.reduce((sum, value) => sum + [...value.handlers.values()].reduce((n, list) => n + list.size, 0), 0); }
  ` + reader, scope);
  const run = script => vm.runInContext(script, scope);
  return { run, read: () => plain(run('readWhatsAppUnreadInMainWorld()')), visits: () => run('visits') };
}

test('WA burst刷新仅重读变动模型，原生change重复事件合并，每三秒完整校对', () => {
  const h = unreadFixture({ count: 1000 });
  assert.deepEqual(h.read(), { state: 'ready', count: 1000 });
  assert.equal(h.visits(), 1000);
  h.run("now += 100; collection._models[0].__x_unreadCount = 7; for(let i=0;i<1000;i++){emit('change:unreadCount', collection._models[0]);emit('change', collection._models[0]);}");
  assert.equal(h.read().count, 1006); assert.equal(h.visits(), 1001);
  for (let i = 0; i < 8; i++) { h.run('now += 100'); assert.equal(h.read().count, 1006); }
  assert.equal(h.visits(), 1001, 'Unchanged burst reads reuse aggregate metadata');
  h.run('now += 100; collection._models[1].__x_unreadCount = 0');
  assert.equal(h.read().count, 1006);assert.equal(h.visits(), 1001, 'An ordinary one-second read does not become a full audit');
  h.run('now = 12999');assert.equal(h.read().count, 1006);assert.equal(h.visits(), 1001);
  h.run('now = 13000');assert.equal(h.read().count, 1005);assert.equal(h.visits(), 2001, 'Missed events are repaired at the fixed three-second audit deadline');
});

test('默认reader保留原聚合契约，内部调度结果只派生已有审计期限', () => {
  for (const events of [false, true]) {
    const h = unreadFixture({ count: 1, events });
    assert.deepEqual(h.read(), { state: 'ready', count: 1 });
    h.run('now += 100');
    assert.deepEqual(plain(h.run('readWhatsAppUnreadInMainWorld(true)')), { snapshot: { state: 'ready', count: 1 }, nextAuditAt: events ? 13000 : 11100 });
    h.run('modulesReady = false');
    assert.deepEqual(plain(h.run('readWhatsAppUnreadInMainWorld(true)')), { snapshot: { state: 'unavailable', reason: 'models-unconfirmed' }, nextAuditAt: 11100 });
  }
});

test('WA归档、静音、可见性、COMMUNITY、结构变化和错误保持真实计数及unavailable语义', () => {
  const h = unreadFixture(); assert.equal(h.read().count, 3);
  h.run("collection._models[0].__x_archive = true; emit('change:archive',collection._models[0]); now += 100"); assert.equal(h.read().count, 2);
  h.run("collection._models[1].__x_mute.expiration = -1; emit('change:mute',collection._models[1]); now += 100"); assert.equal(h.read().count, 1);
  h.run("collection._models[2].excluded = true; emit('change',collection._models[2]); now += 100"); assert.equal(h.read().count, 0);
  h.run("collection._models[0].__x_archive = false; collection._models[0].__x_groupType = 'COMMUNITY'; emit('change',collection._models[0]); now += 100"); assert.equal(h.read().count, 0);
  h.run("delete collection._models[0].__x_groupType; emit('change:groupType',collection._models[0]); now += 100"); assert.equal(h.read().count, 1);
  h.run("collection._models.push(makeChat(4)); emit('add', collection._models.at(-1)); now += 100"); assert.equal(h.read().count, 5);
  h.run("const removed = collection._models.shift(); emit('remove', removed); now += 100"); assert.equal(h.read().count, 4);
  h.run("collection._models[2].__x_unreadCount = 'unknown'; emit('change',collection._models[2]); now += 100"); assert.equal(h.read().state, 'unavailable');
  assert.equal(h.run('listenerCount()'), 0, 'Invalid metadata releases the prior cached observer');
  h.run('collection._models[2].__x_unreadCount = -2; now += 100'); assert.equal(h.read().count, 2);
  h.run("collection._models[2] = makeChat(6); emit('reset'); now += 100"); assert.equal(h.read().count, 6);
  h.run("collection._models.push(collection._models[2]); emit('add'); now += 100"); assert.equal(h.read().state, 'unavailable');
});

test('WA静音到期无需事件即可恢复，时钟回拨及无事件接口仍完整读取', () => {
  const h = unreadFixture({ count: 1 }); h.run('now = 10900; collection._models[0].__x_mute.expiration = 11');
  assert.deepEqual(plain(h.run('readWhatsAppUnreadInMainWorld(true)')),{snapshot:{state:'ready',count:0},nextAuditAt:11000}); h.run('now = 11000'); assert.equal(h.read().count, 1);
  h.run('now = 10900'); assert.equal(h.read().count, 0, 'Clock rollback cannot retain a now-expired mute decision');
  const noEvents = unreadFixture({ events: false }); assert.equal(noEvents.read().count, 3);
  noEvents.run('collection._models[0].__x_unreadCount = 10; now += 100'); assert.equal(noEvents.read().count, 12); assert.equal(noEvents.visits(), 6);
});

test('WA module、collection和predicate替换释放原监听器，pagehide完成清理', () => {
  const h = unreadFixture(); h.read(); assert.equal(h.run('listenerCount()'), 8);
  for (let i = 0; i < 5; i++) {
    h.run('collection = makeCollection([makeChat(8)]); allCollections.push(collection); now += 100');
    assert.equal(h.read().count, 8); assert.equal(h.run('listenerCount()'), 8);
    assert.equal(h.run('[...pageListeners.values()].reduce((sum, list) => sum + list.size, 0)'), 1);
  }
  h.run('getters = { getShouldAppearInList() { visits++; return false; } }; now += 100'); assert.equal(h.read().count, 0); assert.equal(h.run('listenerCount()'), 8);
  h.run('modulesReady = false'); assert.equal(h.read().state, 'unavailable'); assert.equal(h.run('listenerCount()'), 0);
  h.run('modulesReady = true'); assert.equal(h.read().count, 0); assert.equal(h.run('listenerCount()'), 8);
  h.run("for(const listener of [...pageListeners.get('pagehide')])listener()"); assert.equal(h.run('listenerCount()'), 0);
});

test('原生事件订阅失败只回退完整只读，不残留部分监听器或缓存错误数值', () => {
  const h = unreadFixture(); h.run("const nativeOn = collection.on; collection.on = function(name, callback) { nativeOn.call(this,name,callback); if(name === 'change:archive')throw Error('Unsupported event'); }");
  assert.equal(h.read().count, 3); assert.equal(h.run('listenerCount()'), 0);
  h.run('collection._models[0].__x_unreadCount = 10; now += 100'); assert.equal(h.read().count, 12); assert.equal(h.visits(), 6);
});

function node({ parent = null, owned = false, pane = false, selected = false } = {}) {
  const value = { nodeType: 1, parentElement: parent, children: [], owned, pane, selected };
  parent?.children.push(value);
  value.closest = selector => {
    for (let current = value; current; current = current.parentElement) {
      if (selector.includes('data-free-translation') && current.owned || selector === '#pane-side' && current.pane || selector === '[aria-selected="true"]' && current.selected) return current;
    }
    return null;
  };
  value.matches = () => value.selected;
  value.querySelector = () => value.children.find(child => child.selected || child.querySelector());
  return value;
}
const mutation = (target, options = {}) => ({ type: 'childList', target, addedNodes: [], removedNodes: [], ...options });
function needsScan(record, platform = 'whatsapp') { return vm.runInNewContext(filter + 'mutationNeedsScan(record)', { adapterName: platform, record }); }

test('自产译文/辅助输入的挂载、内容及删除不再次触发扫描，混入原生变更不能跳过', () => {
  const row = node(), translation = node({ owned: true }), text = { nodeType: 3, parentElement: translation };
  assert.equal(needsScan(mutation(row, { addedNodes: [translation] })), false);
  assert.equal(needsScan(mutation(row, { removedNodes: [translation] })), false);
  assert.equal(needsScan(mutation(text, { type: 'characterData' })), false);
  assert.equal(needsScan(mutation(row, { addedNodes: [translation, node()] })), true);
  assert.equal(needsScan(mutation(row, { removedNodes: [translation, node()] })), true);
});

test('非当前群侧栏连发不扫正文，选中/取消选中/删除及切换仍触发完整会话检查', () => {
  const pane = node({ pane: true }), other = node({ parent: pane }), selected = node({ parent: pane, selected: true }), preview = node({ parent: other });
  assert.equal(needsScan(mutation(preview, { type: 'characterData' })), false);
  assert.equal(needsScan(mutation(other, { addedNodes: [node()] })), false);
  assert.equal(needsScan(mutation(other, { type: 'attributes', attributeName: 'class' })), false);
  assert.equal(needsScan(mutation(other, { type: 'attributes', attributeName: 'aria-selected' })), true);
  assert.equal(needsScan(mutation(selected, { type: 'characterData' })), true);
  assert.equal(needsScan(mutation(pane, { removedNodes: [selected] })), true);
  assert.equal(needsScan(mutation(pane, { addedNodes: [selected] })), true);
  for (const attributeName of ['class', 'hidden', 'aria-hidden']) assert.equal(needsScan(mutation(pane, { type: 'attributes', attributeName })), true, 'Ancestor visibility changes still invalidate the selected native identity');
  const wrapper = node({ parent: pane }); node({ parent: wrapper, selected: true });
  for (const attributeName of ['class', 'hidden', 'aria-hidden']) assert.equal(needsScan(mutation(wrapper, { type: 'attributes', attributeName })), true);
  assert.equal(needsScan(mutation(preview, { type: 'characterData' }), 'telegram-k'), true, 'Unproven platform structures retain the original observer');
});

test('消息新增/改写/删除/虚拟重挂、附言和会话祖先修改始终保留扫描', () => {
  const row = node(), body = node({ parent: row }), caption = node({ parent: row });
  for (const record of [mutation(row, { addedNodes: [body] }), mutation(body, { type: 'characterData' }), mutation(row, { removedNodes: [body] }), mutation(row, { removedNodes: [body], addedNodes: [body] }), mutation(row, { addedNodes: [caption] }), mutation(row, { type: 'attributes', attributeName: 'data-id' }), mutation(row, { type: 'attributes', attributeName: 'hidden' })]) assert.equal(needsScan(record), true);
});

test('60页×1000群、每100ms到达的原生元数据计数及耗时证据', t => {
  function measure(events) {
    const fixtures = Array.from({ length: 60 }, () => unreadFixture({ count: 1000, events }));
    const start = performance.now();
    for (const h of fixtures) {
      assert.equal(h.read().count, 1000);
      for (let i = 0; i < 50; i++) {
        h.run("now += 100; collection._models[0].__x_unreadCount++; emit('change:unreadCount', collection._models[0]); emit('change', collection._models[0]);");
        assert.equal(h.read().count, 1001 + i);
      }
    }
    return { modelVisits: fixtures.reduce((sum, h) => sum + h.visits(), 0), elapsedMs: Math.round((performance.now() - start) * 100) / 100 };
  }
  const complete = measure(false), incremental = measure(true);
  assert.equal(complete.modelVisits, 60 * 1000 * 51);
  assert.equal(incremental.modelVisits, 60 * (2 * 1000 + 49));
  t.diagnostic(JSON.stringify({ fixture: '60 isolated VM pages, 1000 chats/page, 5 seconds, 10 arrival refreshes/second/page', complete, incremental, modelVisitReductionPercent: Math.round((1 - incremental.modelVisits / complete.modelVisits) * 10000) / 100, limit: 'Synthetic fixed-metadata CPU work; not real Electron multiprocess/network latency or platform acceptance' }));
});
