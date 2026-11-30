'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require.resolve('../src/whatsapp-enhancements-preload.cjs'), 'utf8');

// Unit harness for our own preload only. No Electron, website, login or fixture
// application is started, and no original Free code is loaded or executed.
function harness({ mainFrame = true, stored = null, nativeReady = false } = {}) {
  class Element {
    constructor(name) { this.name = name; this.isConnected = true; this.parentElement = null; this.children = []; this.attributes = new Map(); this.listeners = new Map(); }
    appendChild(child) { child.parentElement = this; child.isConnected = true; this.children.push(child); return child; }
    addEventListener(name, fn) { this.listeners.set(name, fn); }
    removeEventListener(name, fn) { if (this.listeners.get(name) === fn) this.listeners.delete(name); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    setAttribute(name, value) { this.attributes.set(name, value); }
    removeAttribute(name) { this.attributes.delete(name); }
    remove() { this.isConnected = false; if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this); this.parentElement = null; }
    getBoundingClientRect() { return { left: 60 }; }
  }
  const parent = new Element('side-parent'), drawer = new Element('drawer'), side = new Element('side'), head = new Element('head');
  parent.previousElementSibling = { firstElementChild: drawer }; parent.appendChild(side);
  parent.setAttribute('style', 'min-width:20px'); drawer.setAttribute('style', 'position:absolute');
  const callbacks = new Map(), events = [], pageEvents = new Map(), listeners = new Map(), storage = new Map(stored ? [['hg-drag-position', stored]] : []);
  const reads = [], writes = [], worldCalls = [], queries = [], intervals = new Map(); let nextTimer = 0, currentSide = side,clock=0,nextToken=0;
  const window = { addEventListener: (name, fn) => pageEvents.set(name, fn) }; window.top = window;
  const document = {
    head, documentElement: head, querySelector: selector => { queries.push(selector); return selector === '#side' ? currentSide : null; },
    createElement: name => new Element(name),
    addEventListener: (name, fn, options) => listeners.set(name, { fn, capture: options?.capture === true }),
    removeEventListener: (name, fn, capture) => { const entry = listeners.get(name); if (entry?.fn === fn && entry.capture === (capture === true)) listeners.delete(name); }
  };
  const context = {
    window, document, performance:{now:()=>clock}, process: { isMainFrame: mainFrame }, crypto: { randomUUID: () => nextToken++ ? 'unit-page-token-'+nextToken : 'unit-page-token' },
    localStorage: { getItem: name => { reads.push(name); return storage.get(name) ?? null; }, setItem: (name, value) => { writes.push({ name, value }); storage.set(name, value); } },
    setInterval: fn => { const id = ++nextTimer; intervals.set(id, fn); return id; }, clearInterval: id => intervals.delete(id),
    require: name => { assert.equal(name, 'electron'); return {
      ipcRenderer: { on: (name, fn) => callbacks.set(name, fn), send: (channel, payload) => events.push({ channel, payload: JSON.parse(JSON.stringify(payload)) }) },
      contextBridge: { executeInMainWorld: ({ func, args }) => { worldCalls.push(args[0]); return nativeReady?{pinHook:'ready',listHook:'ready',reasonCodes:[]}:{ pinHook: 'unavailable', listHook: 'unavailable', reasonCodes: ['native-list-shape-unconfirmed'] }; } }
    }; }
  };
  vm.runInNewContext(source, context, { timeout: 1000 });
  return { parent, drawer, side, head, listeners, events, reads, writes, worldCalls, queries, intervals, storage,
    presentation: active => callbacks.get('free:chat:presentation')?.({}, { active }),
    config: (platform, readOnlyInspection, pageToken) => callbacks.get('free:chat:config')?.({}, { platform, pageToken, settings: { readOnlyInspection } }),
    status: () => events.filter(event => event.channel === 'free:wa:enhancements-status').at(-1)?.payload,
    handle: () => parent.children.find(child => child.className === 'hg-drag-cloumn'),
    pagehide: () => pageEvents.get('pagehide')?.(),
    tick: () => {clock+=200;[...intervals.values()].forEach(fn => fn());},
    replaceSide: () => { side.isConnected = false; currentSide = null; }
  };
}

test('额外preload仅顶层执行，无配置/纯净版/检查模式不注入DOM、不读写存储、不执行main-world', () => {
  const child = harness({ mainFrame: false }); assert.deepEqual(child.events, []); assert.deepEqual(child.reads, []);
  const h = harness(); assert.equal(h.events[0].channel, 'free:wa:enhancements-ready'); assert.equal(h.status().pageToken, 'unit-page-token');
  h.config('whatsapp', true); h.config('whatsapp-pure', false); h.config('whatsapp', undefined);
  assert.deepEqual(h.worldCalls, []); assert.deepEqual(h.reads, []); assert.deepEqual(h.writes, []); assert.equal(h.head.children.length, 0); assert.equal(h.handle(), undefined);
  assert.equal(h.status().readOnlyInspection, true);
});

test('首次有效配置补齐可能被导航撤销的增强握手，后续chat恢复不重建功能',()=>{
  const h=harness({nativeReady:true,stored:'flex:0 0 375px'}),ready=()=>h.events.filter(event=>event.channel==='free:wa:enhancements-ready');
  const startupToken=ready()[0].payload.pageToken;h.config('whatsapp',false,'public-chat-initial');assert.equal(ready().length,2);assert.notEqual(ready()[1].payload.pageToken,startupToken);
  const handle=h.handle(),style=h.head.children[0],interval=[...h.intervals.keys()][0],calls=h.worldCalls.length,queries=h.queries.length,reads=h.reads.length;
  handle.listeners.get('mousedown')();const move=h.listeners.get('mousemove').fn,oldToken=h.status().pageToken,count=h.events.length;
  h.config('whatsapp',false,'public-chat-initial');assert.equal(h.events.length,count);
  h.config('whatsapp',false,'public-chat-recovered');assert.equal(ready().length,3);assert.notEqual(ready()[2].payload.pageToken,oldToken);assert.equal(h.status().pageToken,ready()[2].payload.pageToken);assert.equal(h.status().pinHook,'ready');assert.equal(h.status().divider,'ready');
  assert.equal(h.events.at(-2).channel,'free:wa:enhancements-ready');assert.equal(h.events.at(-1).channel,'free:wa:enhancements-status');assert.equal(h.handle(),handle);assert.equal(h.head.children[0],style);assert.equal(h.listeners.get('mousemove').fn,move);assert.deepEqual([...h.intervals.keys()],[interval]);assert.equal(h.worldCalls.length,calls);assert.equal(h.queries.length,queries);assert.equal(h.reads.length,reads);assert.equal(h.writes.length,0);
  const recovered=h.events.length;h.config('whatsapp',false,'public-chat-recovered');assert.equal(h.events.length,recovered);h.pagehide();h.config('whatsapp',false,'public-chat-after-close');assert.equal(h.events.length,recovered);
});
test('只有普通WA有效主chat令牌轮换触发恢复，检查模式也能重新上报但不启用功能',()=>{
  const h=harness(),ready=()=>h.events.filter(event=>event.channel==='free:wa:enhancements-ready');
  h.config('whatsapp',true,'public-chat-initial');for(const token of [undefined,'',42,'invalid token'])h.config('whatsapp',true,token);assert.equal(ready().length,2);
  h.config('whatsapp-pure',false,'public-chat-other-platform');assert.equal(ready().length,2);
  h.config('whatsapp',true,'public-chat-recovered');assert.equal(ready().length,3);assert.equal(h.status().readOnlyInspection,true);assert.equal(h.status().pageToken,ready()[2].payload.pageToken);assert.deepEqual(h.worldCalls,[]);assert.equal(h.handle(),undefined);assert.equal(h.intervals.size,0);
});
test('已就绪native hooks每秒核对一次，拖线仍200ms协调且切回立即核对；离页后旧配置不能重启',()=>{
  const h=harness({nativeReady:true});h.config('whatsapp',false);const calls=h.worldCalls.length,queries=h.queries.length;
  for(let n=0;n<4;n++)h.tick();assert.equal(h.worldCalls.length,calls);assert.equal(h.queries.length,queries+4);h.tick();assert.equal(h.worldCalls.length,calls+1);
  h.presentation(false);const backgroundQueries=h.queries.length;for(let n=0;n<5;n++)h.tick();assert.equal(h.worldCalls.length,calls+2);assert.equal(h.queries.length,backgroundQueries);
  h.presentation(true);assert.equal(h.worldCalls.length,calls+3);h.pagehide();const closed=h.worldCalls.length;h.config('whatsapp',false);h.tick();assert.equal(h.worldCalls.length,closed);assert.equal(h.intervals.size,0);
});

test('普通版拖线精确恢复完整flex，按clientX-left+6拖动并同步本地drawer宽度', () => {
  const h = harness({ stored: 'flex:0 0 375px' }); h.config('whatsapp', false);
  assert.equal(h.parent.getAttribute('style'), 'flex:0 0 375px'); assert.equal(h.drawer.getAttribute('style'), 'flex:0 0 375px');
  assert.equal(h.status().divider, 'ready'); assert.equal(h.status().pinHook, 'unavailable');
  const css = h.head.children[0].textContent;
  for (const rule of ['width:6px', 'right:0', 'z-index:99999', 'cursor:col-resize', 'background:#1fa855', 'left:2px', 'width:2px', 'background-color:#fff']) assert.ok(css.includes(rule), rule);
  h.handle().listeners.get('mousedown')(); assert.equal(h.listeners.get('mousemove').capture, true);
  h.listeners.get('mousemove').fn({ clientX: 350 });
  assert.equal(h.storage.get('hg-drag-position'), 'flex:0 0 296px'); assert.equal(h.parent.getAttribute('style'), 'flex:0 0 296px'); assert.equal(h.drawer.getAttribute('style'), 'flex:0 0 296px');
  h.listeners.get('mouseup').fn(); assert.equal(h.listeners.size, 0);
  // No invented minimum or maximum width is applied.
  h.handle().listeners.get('mousedown')(); h.listeners.get('mousemove').fn({ clientX: 0 }); assert.equal(h.storage.get('hg-drag-position'), 'flex:0 0 -54px');
});

test('转入检查模式撤销hook和拖线、恢复先前完整样式，保留已保存宽度且不再响应拖动', () => {
  const h = harness(); h.config('whatsapp', false); const oldHandle = h.handle(); oldHandle.listeners.get('mousedown')();
  h.listeners.get('mousemove').fn({ clientX: 450 }); const writes = h.writes.length;
  h.config('whatsapp', true);
  assert.equal(h.parent.getAttribute('style'), 'min-width:20px'); assert.equal(h.drawer.getAttribute('style'), 'position:absolute');
  assert.equal(h.storage.get('hg-drag-position'), 'flex:0 0 396px'); assert.equal(h.handle(), undefined); assert.equal(h.head.children.length, 0); assert.equal(h.listeners.size, 0); assert.equal(h.intervals.size, 0);
  assert.deepEqual(h.worldCalls, [true, false]); h.tick(); assert.equal(h.writes.length, writes); assert.equal(h.status().readOnlyInspection, true);
});

test('导航清理不覆盖网站后续样式，不删除持久化宽度，也不发送失效状态', () => {
  const h = harness(); h.config('whatsapp', false); h.handle().listeners.get('mousedown')(); h.listeners.get('mousemove').fn({ clientX: 500 });
  h.parent.setAttribute('style', 'flex:1 1 auto'); const count = h.events.length; h.pagehide(); h.tick();
  assert.equal(h.parent.getAttribute('style'), 'flex:1 1 auto'); assert.equal(h.drawer.getAttribute('style'), 'position:absolute'); assert.equal(h.storage.get('hg-drag-position'), 'flex:0 0 446px'); assert.equal(h.intervals.size, 0); assert.equal(h.events.length, count);
});

test('损坏的保存值不能注入任意CSS，也不能伪报拖线就绪', () => {
  const h = harness({ stored: 'flex:0 0 375px;position:fixed' }); h.config('whatsapp', false);
  assert.equal(h.status().divider, 'unavailable'); assert.ok(h.status().reasonCodes.includes('divider-saved-width-invalid')); assert.equal(h.handle(), undefined);
  assert.equal(h.parent.getAttribute('style'), 'min-width:20px'); assert.deepEqual(h.writes, []);
});

test('后台不读取拖线布局，原生hook继续核对；切回立即恢复且不销毁现有拖线', () => {
  const h=harness();h.config('whatsapp',false);const handle=h.handle();
  handle.listeners.get('mousedown')();assert.ok(h.listeners.has('mousemove'));
  h.presentation(false);assert.equal(h.listeners.size,0);const queries=h.queries.length,calls=h.worldCalls.length;
  for(let i=0;i<100;i++)h.tick();
  assert.equal(h.queries.length,queries);assert.equal(h.worldCalls.length,calls+100);assert.ok(h.worldCalls.every(Boolean));assert.equal(h.handle(),handle);
  handle.listeners.get('mousedown')();assert.equal(h.listeners.size,0);
  h.presentation(true);assert.equal(h.queries.length,queries+1);assert.equal(h.handle(),handle);
  h.presentation(true);assert.equal(h.queries.length,queries+1);
  handle.listeners.get('mousedown')();assert.ok(h.listeners.has('mousemove'));h.pagehide();
});

test('后台标记先于配置时仍安装原生hook，前台才构建拖线；导航后旧通知无效', () => {
  const h=harness();h.presentation(false);h.config('whatsapp',false);h.tick();
  assert.deepEqual(h.worldCalls,[true,true]);assert.equal(h.queries.length,0);assert.equal(h.handle(),undefined);
  h.presentation('true');assert.equal(h.handle(),undefined);h.presentation(true);assert.ok(h.handle());
  h.pagehide();const count=h.queries.length;h.presentation(false);h.presentation(true);h.tick();assert.equal(h.queries.length,count);assert.equal(h.handle(),undefined);
});

function nativeHarness({ stored = '{}', shape = 'plain', storageFails = false } = {}) {
  let value = stored, failWrites = storageFails, time = 2000;
  const writes = [], nativeCalls = [], models = new Map(), loads = [];
  const bridge = { getPinLimit: () => 3, setPin: (...args) => { nativeCalls.push(args); return Promise.resolve('native-result'); } };
  const originalPin = bridge.setPin, originalLimit = bridge.getPinLimit;
  function nativeFlatList(props) { var ref = props.ref; void ref; return props; }
  const memo = { $$typeof: Symbol.for('react.memo'), type: nativeFlatList };
  const flatList = shape === 'memo' ? { default: memo } : shape === 'unknown' ? { default: function unknown(props) { return props; } } : { default: nativeFlatList };
  const collection={get:id=>models.get(id.user)},modules={WAWebChatPinBridge:bridge,WAWebChatCollection:{ChatCollection:collection},'WAWebFlatList.react':flatList};
  const window = { require: name => { loads.push(name); return modules[name]; } };
  const localStorage = { getItem: name => { assert.equal(name, 'hg-pin-chat'); return value; }, setItem: (name, next) => { assert.equal(name, 'hg-pin-chat'); if (failWrites) throw Error('unit storage full'); value = next; writes.push(next); } };
  const context = { window, localStorage, Date: { now: () => ++time } };
  vm.runInNewContext(source.slice(source.indexOf('function reconcileWhatsAppNativePins(')) + '\nthis.reconcile = reconcileWhatsAppNativePins;', context, { timeout: 1000 });
  return { bridge, flatList, memo, modules, nativeCalls, writes, loads, models, originalPin, originalLimit, originalList: nativeFlatList,
    reconcile: context.reconcile, saved: () => value, setStorageFailure: next => { failWrites = next; },
    render: props => (shape === 'memo' ? memo.type : flatList.default)(props),
    chat: (user, { lid = false, phone = '' } = {}) => { const chat = { id: { user, isLid: () => lid }, pin: 0, ...(phone ? { contact: { phoneNumber: { user: phone } } } : {}) }; models.set(user, chat); return chat; }
  };
}

test('native健康核对检测模块和memo导出替换，撤销旧包装后只安装完整新一对',()=>{
  const h=nativeHarness({shape:'memo'});h.reconcile(true);const oldPin=h.bridge.setPin,oldMemo=h.memo;
  function replacementList(props){var ref=props.ref;void ref;return props;}
  h.flatList.default={$$typeof:Symbol.for('react.memo'),type:replacementList};
  assert.equal(h.reconcile(true).pinHook,'ready');assert.equal(oldMemo.type,h.originalList);assert.notEqual(h.flatList.default.type,replacementList);assert.notEqual(h.bridge.setPin,oldPin);
  const replacement={getPinLimit:()=>5,setPin:()=>Promise.resolve()},originalPin=replacement.setPin;h.modules.WAWebChatPinBridge=replacement;
  assert.equal(h.reconcile(true).pinHook,'ready');assert.equal(h.bridge.setPin,h.originalPin);assert.equal(replacement.getPinLimit(),Infinity);assert.notEqual(replacement.setPin,originalPin);
  delete h.modules['WAWebFlatList.react'];assert.equal(h.reconcile(true).pinHook,'unavailable');assert.equal(replacement.setPin,originalPin);assert.equal(replacement.getPinLimit(),5);
});

test('原生桥接支持4个以上本地置顶，普通取消仅删本地，既有native置顶取消委托native', async () => {
  const h = nativeHarness();
  for (const user of ['101', '102', '103', '104', '105', '201']) h.chat(user);
  assert.equal(h.reconcile(true).pinHook, 'ready'); assert.equal(h.bridge.getPinLimit(), Infinity);
  for (const user of ['101', '102', '103', '104', '105']) await h.bridge.setPin({ chatId: { user }, newPinTime: 123 });
  assert.equal(Object.keys(JSON.parse(h.saved())).length, 5); assert.equal(h.nativeCalls.length, 0);
  await h.bridge.setPin({ chatId: { user: '104' }, newPinTime: 0 });
  assert.equal(Object.hasOwn(JSON.parse(h.saved()), '104'), false); assert.equal(h.nativeCalls.length, 0);
  assert.equal(await h.bridge.setPin({ chatId: { user: '201' }, newPinTime: 0 }), 'native-result'); assert.equal(h.nativeCalls.length, 1);
});

test('新版 FlatList 的逗号变量声明可直接恢复五个已有置顶，刷新后无需重写', () => {
  const stored = '{"101":11,"102":12,"103":13,"104":14,"105":15}';
  for (const opening of ['initial', 'reload']) {
    const h = nativeHarness({ stored });
    function L(t) { var n, a = t.ref; return t; }
    h.modules['WAWebFlatList.react'] = { FlatList: L };
    assert.equal(h.reconcile(true).pinHook, 'ready', opening);
    const rows = ['201', '105', '103', '202', '101', '104', '102'].map(user => h.chat(user));
    const list = h.modules['WAWebFlatList.react'].FlatList({ 'aria-rowcount': rows.length, data: rows });
    assert.deepEqual(Array.from(list.data, chat => chat.id.user), ['105', '103', '101', '104', '102', '201', '202']);
    assert.deepEqual(Array.from(list.data, chat => chat.pin), [15, 13, 11, 14, 12, 0, 0]);
    assert.equal(h.saved(), stored);
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.nativeCalls, []);
  }
});

test('逗号声明从其他对象读取 ref 时保留原生列表和置顶上限', () => {
  const h = nativeHarness();
  function Other(props, other) { var n, a = other.ref; return props; }
  h.modules['WAWebFlatList.react'] = { FlatList: Other };
  assert.equal(h.reconcile(true).pinHook, 'unavailable');
  assert.equal(h.modules['WAWebFlatList.react'].FlatList, Other);
  assert.equal(h.bridge.getPinLimit(), 3);
});

test('native FlatList按原输入顺序稳定分区，兼容LID/电话号码，并可从本地map重新加载', async () => {
  for (const shape of ['plain', 'memo']) {
    const h = nativeHarness({ shape }); const one = h.chat('101'), two = h.chat('102'), other = h.chat('201'), lid = h.chat('301', { lid: true, phone: '401' });
    h.reconcile(true);
    for (const user of ['101', '301', '102']) await h.bridge.setPin({ chatId: { user }, newPinTime: 123 });
    const rows = [{ data: other }, { data: two }, { data: lid }, { data: one }], props = { 'aria-rowcount': rows.length, data: rows, ref: null };
    assert.equal(h.render(props), props); assert.deepEqual(Array.from(props.data, row => row.data.id.user), ['102', '301', '101', '201']);
    const saved = JSON.parse(h.saved()); assert.equal(lid.pin, saved['401']); assert.equal(one.pin, saved['101']);
    const reloaded = nativeHarness({ shape, stored: h.saved() }); const newOther = reloaded.chat('201'), newLid = reloaded.chat('301', { lid: true, phone: '401' });
    reloaded.reconcile(true); const restored = { 'aria-rowcount': 2, data: [newOther, newLid], ref: null }; reloaded.render(restored);
    assert.deepEqual(Array.from(restored.data, chat => chat.id.user), ['301', '201']); assert.equal(newLid.pin, saved['401']);
  }
});

test('停止native hooks恢复原导出和本地pin的内存显示值，不覆盖后续native改变、不删除存储', async () => {
  const h = nativeHarness({ shape: 'memo' }), one = h.chat('101'), two = h.chat('102'); h.reconcile(true);
  for (const user of ['101', '102']) await h.bridge.setPin({ chatId: { user }, newPinTime: 123 });
  h.render({ 'aria-rowcount': 2, data: [one, two], ref: null }); const saved = h.saved(); two.pin = 9999;
  h.reconcile(false);
  assert.equal(h.bridge.getPinLimit, h.originalLimit); assert.equal(h.bridge.setPin, h.originalPin); assert.equal(h.memo.type, h.originalList);
  assert.equal(one.pin, 0); assert.equal(two.pin, 9999); assert.equal(h.saved(), saved);
  const neverStarted = nativeHarness(); neverStarted.reconcile(false); assert.deepEqual(neverStarted.loads, []); assert.deepEqual(neverStarted.writes, []);
});

test('取消最后一个本地pin立即恢复模型，不等待下一次列表重排或调用原生取消',async()=>{
  const h=nativeHarness(),chat=h.chat('101');h.reconcile(true);
  await h.bridge.setPin({chatId:chat.id,newPinTime:123});h.render({'aria-rowcount':1,data:[chat],ref:null});assert.ok(chat.pin>0);
  await h.bridge.setPin({chatId:chat.id,newPinTime:0});assert.equal(chat.pin,0);assert.deepEqual(JSON.parse(h.saved()),{});assert.equal(h.nativeCalls.length,0);
});

test('取消本地pin只恢复对应聊天，原生pin值和其后服务器更新不被覆盖',async()=>{
  const h=nativeHarness(),one=h.chat('101'),two=h.chat('102');one.pin=88;h.reconcile(true);
  for(const chat of [one,two])await h.bridge.setPin({chatId:chat.id,newPinTime:123});
  h.render({'aria-rowcount':2,data:[one,two],ref:null});const twoPin=two.pin;
  await h.bridge.setPin({chatId:one.id,newPinTime:0});assert.equal(one.pin,88);assert.equal(two.pin,twoPin);assert.equal(h.nativeCalls.length,0);
  assert.equal(await h.bridge.setPin({chatId:one.id,newPinTime:0}),'native-result');assert.equal(h.nativeCalls.length,1);
  two.pin=9999;await h.bridge.setPin({chatId:two.id,newPinTime:0});assert.equal(two.pin,9999);
});

test('列表再次应用本地pin之前观察到的服务器pin更新成为恢复基线',async()=>{
  const h=nativeHarness(),chat=h.chat('101');h.reconcile(true);await h.bridge.setPin({chatId:chat.id,newPinTime:123});
  const render=()=>h.render({'aria-rowcount':1,data:[chat],ref:null});render();chat.pin=4444;render();assert.notEqual(chat.pin,4444);
  await h.bridge.setPin({chatId:chat.id,newPinTime:0});assert.equal(chat.pin,4444);
});

test('LID补出电话号码后取消会清除两种本地别名并恢复被替换的模型',async()=>{
  const h=nativeHarness({stored:'{"301":100,"401":200}'}),old=h.chat('301',{lid:true});h.reconcile(true);
  h.render({'aria-rowcount':1,data:[old],ref:null});assert.equal(old.pin,100);
  const current=h.chat('301',{lid:true,phone:'401'});current.pin=55;h.render({'aria-rowcount':1,data:[current],ref:null});assert.equal(current.pin,200);
  await h.bridge.setPin({chatId:current.id,newPinTime:0});assert.deepEqual(JSON.parse(h.saved()),{});assert.equal(old.pin,0);assert.equal(current.pin,55);assert.equal(h.nativeCalls.length,0);
});

test('native列表形态未确证或保存map损坏时不单独放开pin数量，也不覆写原数据', () => {
  for (const options of [{ shape: 'unknown' }, { stored: '{broken' }, { stored: '{"101":"bad"}' }]) {
    const h = nativeHarness(options), before = h.saved(), result = h.reconcile(true);
    assert.equal(result.pinHook, 'unavailable'); assert.equal(h.bridge.getPinLimit(), 3); assert.equal(h.bridge.setPin, h.originalPin); assert.equal(h.saved(), before); assert.deepEqual(h.writes, []);
  }
});

test('本地pin存储失败保留旧map、拒绝操作、不回退native发送，成功后恢复状态', async () => {
  const h = nativeHarness({ storageFails: true }); h.chat('101'); h.reconcile(true);
  await assert.rejects(h.bridge.setPin({ chatId: { user: '101' }, newPinTime: 123 }), /storage/);
  assert.equal(h.saved(), '{}'); assert.equal(h.nativeCalls.length, 0); assert.equal(h.reconcile(true).pinHook, 'unavailable');
  h.setStorageFailure(false); await h.bridge.setPin({ chatId: { user: '101' }, newPinTime: 123 }); assert.equal(h.reconcile(true).pinHook, 'ready'); assert.equal(Object.keys(JSON.parse(h.saved())).length, 1);
});

test('实机验收随机标记落在可见名称，行复用后同target校验失败，清理不保留身份标记', () => {
  const verification = fs.readFileSync(require.resolve('./fixtures/ordinary-pin-verification.cjs'), 'utf8');
  const start = verification.indexOf('function ordinaryPage(input) {'), end = verification.indexOf('\n// END ordinary-page', start);
  assert.ok(start >= 0 && end > start);
  const attributes = new Map();
  const name = { isConnected: true, getBoundingClientRect: () => ({ width: 150, height: 20 }), closest: () => null, setAttribute: (key, value) => attributes.set(key, value), getAttribute: key => attributes.get(key) ?? null, removeAttribute: key => attributes.delete(key) };
  let bindingPeer = '101@lid'; name.parentElement = { querySelector: () => ({ getAttribute: () => bindingPeer }) };
  const buttonAttributes = new Map([['data-testid', 'context-btn']]);
  const contextButton = { isConnected: true, getBoundingClientRect: () => ({ width: 20, height: 20 }), closest: () => null, setAttribute: (key, value) => buttonAttributes.set(key, value), getAttribute: key => buttonAttributes.get(key) ?? null, removeAttribute: key => buttonAttributes.delete(key) };
  const model = user => ({ __x_id: { user, server: 'lid', _serialized: `${user}@lid` }, pin: 0 });
  const row = { isConnected: true, __reactProps$unit: { chat: model('101') }, getBoundingClientRect: () => ({ top: 10, bottom: 90, width: 400, height: 80 }), closest: () => null, querySelectorAll: selector => selector.startsWith('.lw-mark-wrap') ? [name] : selector === 'button[data-testid="context-btn"]' ? [contextButton] : [], contains: candidate => candidate === name || candidate === contextButton };
  const pane = { getBoundingClientRect: () => ({ top: 0, bottom: 700 }), querySelectorAll: () => [row] };
  const flatWrapper = () => {}, limit = () => Infinity, pin = () => {};
  const flatList = { FlatList: flatWrapper }, bridge = { getPinLimit: limit, setPin: pin };
  const addon = { enabled: true, pins: {}, patches: [{ holder: flatList, key: 'FlatList', wrapper: flatWrapper }, { holder: bridge, key: 'getPinLimit', wrapper: limit }, { holder: bridge, key: 'setPin', wrapper: pin }] };
  const window = { require: key => ({ 'WAWebFlatList.react': flatList, WAWebChatPinBridge: bridge, WAWebChatCollection: {} }[key]) };
  window[Symbol.for('free.rebuild.whatsapp.native-pins.v1')] = addon;
  const context = {
    window, localStorage: { getItem: () => '{}' },
    document: {
      querySelector: selector => selector === '#pane-side' ? pane : selector.startsWith('[data-free-ordinary-pin-target=') && attributes.has('data-free-ordinary-pin-target') ? name : selector.startsWith('[data-free-ordinary-pin-context=') && buttonAttributes.has('data-free-ordinary-pin-context') ? contextButton : null,
      querySelectorAll: selector => selector === '[data-free-ordinary-pin-target]' ? attributes.has('data-free-ordinary-pin-target') ? [name] : [] : selector === '[data-free-ordinary-pin-context]' && buttonAttributes.has('data-free-ordinary-pin-context') ? [contextButton] : []
    }
  };
  vm.runInNewContext(verification.slice(start, end) + '\nthis.inspect = ordinaryPage;', context);
  const marker = '5689e2b5-3d2f-4bbb-b690-f8e96e74907a';
  const inspect = operation => context.inspect({ operation, target: '101@lid', key: '101', pinning: true, marker });
  assert.equal(inspect('mark-row').marked, true); assert.equal(attributes.get('data-free-ordinary-pin-target'), marker);
  assert.equal(inspect('target-guard'), true, '名称节点没有React字段，绑定依据必须是已核验的所属行');
  const buttonMarker = 'unit-context-button';
  assert.equal(context.inspect({ operation: 'mark-context-button', target: '101@lid', key: '101', marker, contextMarker: buttonMarker }).marked, true);
  assert.equal(context.inspect({ operation: 'target-guard', target: '101@lid', key: '101', marker, pinning: true, contextMarker: buttonMarker }), true);
  row.__reactProps$unit.chat = model('202');
  assert.equal(inspect('target-guard'), false, '虚拟列表复用DOM后不能对旧target执行动作');
  row.__reactProps$unit.chat = model('101'); bindingPeer = '202@lid';
  assert.equal(inspect('mark-row').peerMatches, false, 'React行已更新但Name包装仍绑定旧peer时不得通过');
  assert.equal(inspect('target-guard'), false);
  inspect('clear-row-marker'); assert.equal(attributes.size, 0);
  assert.equal(buttonAttributes.has('data-free-ordinary-pin-context'), false);
  row.__reactProps$unit.chat = model('202');
  assert.equal(inspect('mark-row').found, false);
});

test('实机菜单只匹配原生BUTTON menuitem的exact叶标签，快捷键合并文本不影响，不以嵌套全文兜底', () => {
  const verification = fs.readFileSync(require.resolve('./fixtures/ordinary-pin-verification.cjs'), 'utf8');
  const start = verification.indexOf('function ordinaryPage(input) {'), end = verification.indexOf('\n// END ordinary-page', start);
  const attributes = new Map();
  const button = { tagName: 'BUTTON', isConnected: true, getBoundingClientRect: () => ({ width: 160, height: 40 }), closest: () => null, querySelectorAll: () => [{ children: [], textContent: '置顶聊天' }, { children: [], textContent: 'Ctrl+Alt+P' }], setAttribute: (key, value) => attributes.set(key, value) };
  const context = { window: {}, document: { querySelector: () => null, querySelectorAll: selector => selector === '[role="menuitem"]' ? [button] : [] } };
  vm.runInNewContext(verification.slice(start, end) + '\nthis.inspect=ordinaryPage;', context);
  let result = context.inspect({ operation: 'mark-pin-menu-item', pinning: true, menuMarker: 'unit-menu' });
  assert.equal(result.matchCount, 1); assert.deepEqual(Array.from(result.labels), ['置顶聊天']); assert.equal(attributes.get('data-free-ordinary-pin-menu'), 'unit-menu');
  attributes.clear(); button.querySelectorAll = () => [{ children: [{}], textContent: '置顶聊天' }];
  result = context.inspect({ operation: 'mark-pin-menu-item', pinning: true, menuMarker: 'unit-menu' });
  assert.equal(result.matchCount, 0); assert.equal(attributes.size, 0);
});

test('实机验收等待真实虚拟行挂载且连续稳定，不能把空的旧视口当就绪', async () => {
  const verification = fs.readFileSync(require.resolve('./fixtures/ordinary-pin-verification.cjs'), 'utf8');
  const start = verification.indexOf('function ordinaryPage(input) {'), end = verification.indexOf('\n// END ordinary-page', start);
  let frames = 0;
  const row = { isConnected: true, __reactProps$unit: { chat: { __x_id: { user: '101', server: 'lid', _serialized: '101@lid' }, pin: 0 } }, getBoundingClientRect: () => ({ top: 0, bottom: 76, height: 76, width: 400 }), closest: () => null };
  const pane = { scrollTop: 0, clientHeight: 400, scrollHeight: 1000, getBoundingClientRect: () => ({ top: 0, bottom: 400 }), querySelectorAll: () => frames >= 4 ? [row] : [] };
  const context = { window: {}, localStorage: { getItem: () => '{}' }, document: { querySelector: selector => selector === '#pane-side' ? pane : null }, performance: { now: () => frames * 16 }, setTimeout, clearTimeout, requestAnimationFrame: callback => { frames++; queueMicrotask(callback); } };
  vm.runInNewContext(verification.slice(start, end) + '\nthis.inspect=ordinaryPage;', context);
  const result = await context.inspect({ operation: 'settle-rows' });
  assert.equal(result.settled, true); assert.equal(result.mountedRowCount, 1); assert.ok(result.observations >= 6); assert.ok(frames >= 6);
});

test('实机候选收集和目标定位等待每个视口，并检查刚滚到的最终视口', async () => {
  const verification = fs.readFileSync(require.resolve('./fixtures/ordinary-pin-verification.cjs'), 'utf8');
  const start = verification.indexOf('function safeRowTrace(value) {'), end = verification.indexOf('\n// END row-verification', start);
  let viewport = 0, mounted = false, previouslyMarked = false; const operations = [];
  const first = ['101', '102', '103'].map(serialized => ({ serialized, key: serialized })), last = [{ serialized: '104', key: '104' }];
  const geometry = () => ({ top: viewport * 300, scrollTop: viewport * 300, clientHeight: 400, scrollHeight: 700, atEnd: viewport === 1 });
  const context = {
    report: { diagnostics: { selectionPages: [], actions: [] } }, targetHash: value => `hash:${value}`, randomUUID: () => 'unit-marker',
    requireCheck: (value, code) => assert.ok(value, code), CheckFailure: Error, guard: async () => {}, delay: async () => {},
    page: { locator: () => ({ count: async () => 1 }) },
    inspect: async (operation, input = {}) => {
      operations.push(operation);
      if (operation === 'scroll') { viewport = typeof input.top === 'number' ? 0 : 1; mounted = false; previouslyMarked = false; return geometry(); }
      if (operation === 'settle-rows') { mounted = true; return { ...geometry(), settled: true, mountedRowCount: 4, observations: 3, elapsedMs: 48, fingerprintInputs: [] }; }
      assert.equal(mounted, true, `${operation}不得发生在视口挂载确认前`);
      if (operation === 'candidates') return viewport ? last : first;
      if (operation === 'mark-row') { const found = viewport === 1 && input.target === '104', result = { ...geometry(), found, marked: found, peerMatches: found, wasMarked: previouslyMarked, fingerprintInputs: [] }; if (found) previouslyMarked = true; return result; }
      throw Error('unexpected unit operation');
    }
  };
  vm.runInNewContext(verification.slice(start, end) + '\nthis.collect=collectCandidates;this.find=findRow;', context);
  const candidates = await context.collect(); assert.deepEqual(Array.from(candidates, candidate => candidate.serialized), ['101', '102', '103', '104']);
  const action = {}; await context.find('104', action);
  assert.equal(action.findRow.matchedOnPage, 2); assert.equal(action.findRow.pages[1].scrollTop, 300); assert.equal(action.findRow.pages[1].atEnd, true);
  assert.equal(operations.filter(operation => operation === 'mark-row').length, 3);
});

test('实机Name绑定等待保持同视口，拒绝旧peer，待同节点稳定后才放行；丢失目标明确超时', async () => {
  const verification = fs.readFileSync(require.resolve('./fixtures/ordinary-pin-verification.cjs'), 'utf8');
  const start = verification.indexOf('function safeRowTrace(value) {'), end = verification.indexOf('\n// END row-verification', start);
  let clock = 0, missing = false, cleared = false;
  const context = {
    Date: { now: () => clock }, targetHash: value => `hash:${value}`, CheckFailure: Error,
    delay: async milliseconds => { clock += milliseconds; }, guard: async () => {},
    inspect: async operation => {
      if (operation === 'clear-row-marker') { cleared = true; return true; }
      assert.equal(operation, 'mark-row', 'Name绑定等待中不得滚动视口或打开菜单');
      return { found: !missing, marked: !missing && clock >= 120, peerMatches: !missing && clock >= 120, wasMarked: !missing && clock >= 160, nameCount: clock < 80 ? 0 : 1, fingerprintInputs: [] };
    }
  };
  vm.runInNewContext(verification.slice(start, end) + '\nthis.waitName=waitForNameBinding;', context);
  const initial = { found: true, marked: false, nameCount: 0, fingerprintInputs: [] }, trace = {};
  await context.waitName('101', 'unit-marker', initial, trace);
  assert.equal(trace.nameBinding.stable, true); assert.equal(clock, 160); assert.ok(trace.nameBinding.polls.some(poll => poll.nameCount === 1 && !poll.peerMatches));
  clock = 0; missing = true; cleared = false; const disappeared = {};
  await assert.rejects(context.waitName('101', 'unit-marker', initial, disappeared), /native-name-binding-timeout/);
  assert.equal(clock, 2000); assert.equal(cleared, true); assert.equal(disappeared.nameBinding.stable, false);
});

test('整组实机验收仅接受同账号同源码且4/4完成的零pin定位证据', () => {
  const verification = fs.readFileSync(require.resolve('./fixtures/ordinary-pin-verification.cjs'), 'utf8');
  const start = verification.indexOf('function requireSuccessfulRowDiagnostic() {'), end = verification.indexOf('\n// END diagnostic-guard', start);
  const valid = { diagnosticOnly: true, diagnosticCompleted: true, accountScopeHash: 'scope-hash', restoration: { scrollRestored: true }, sourceHashes: { preload: 'same-preload', script: 'same-script' }, diagnostics: { selectedTargetCount: 4, nativeMenuClickAttempts: 0, actions: Array.from({ length: 4 }, () => ({ kind: 'locate-only', completed: true })) } };
  let prior = valid;
  const context = { fs: { readFileSync: () => JSON.stringify(prior) }, path: { join: () => 'unit' }, root: 'unit', scope: 'scope-hash', report: { sourceHashes: valid.sourceHashes, checks: {} }, CheckFailure: Error, requireCheck: (value, code) => { if (!value) throw Error(code); } };
  vm.runInNewContext(verification.slice(start, end) + '\nthis.requireEvidence=requireSuccessfulRowDiagnostic;', context);
  for (const changed of [
    { ...valid, accountScopeHash: 'other-scope' },
    { ...valid, sourceHashes: { ...valid.sourceHashes, script: 'old-script' } },
    { ...valid, diagnostics: { ...valid.diagnostics, nativeMenuClickAttempts: 1 } },
    { ...valid, diagnostics: { ...valid.diagnostics, actions: valid.diagnostics.actions.map((action, index) => index === 2 ? { ...action, completed: false } : action) } }
  ]) { prior = changed; assert.throws(() => context.requireEvidence(), /four-target-zero-pin-diagnostic-required/); }
  prior = valid; context.requireEvidence(); assert.equal(context.report.checks.currentSourceFourTargetZeroPinDiagnostic, true);
});
