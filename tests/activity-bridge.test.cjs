'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), { EventEmitter } = require('node:events');
const { ActivityBridge } = require('../src/activity-bridge.cjs');
function harness(platform = 'whatsapp') {
  const ipcMain = new EventEmitter(), contents = new EventEmitter(), messages = [], states = [], sent = [];
  contents.mainFrame = { url: 'https://web.whatsapp.com/' }; contents.isDestroyed = () => false; contents.send = (channel, payload) => sent.push({ channel, payload });
  const record = { id: 'public-window', view: { webContents: contents } }, account = { id: record.id, platform, isOff: false }, views = new Map([[record.id, record]]);
  let readOnly = false;
  const bridge = new ActivityBridge({ ipcMain, views, getAccount: () => account, isReadOnly: () => readOnly, onMessage: (r, p) => messages.push({ id: r.id, ...p }), onState: (_r, p) => states.push(p) });
  bridge.register(record); const event = { sender: contents, senderFrame: contents.mainFrame };
  const emit = (channel, payload, origin = event) => ipcMain.emit('free:wa:' + channel, origin, payload);
  contents.emit('dom-ready'); let challenge = sent.at(-1).payload.challenge;
  const ready = (pageToken = 'public-page-token') => emit('activity-ready', { pageToken, challenge });
  ready();
  const payload = (extra = {}) => ({ pageToken: 'public-page-token', challenge, source: 'whatsapp-native', state: 'ready', reason: '', messagesReady: true, connection: { state: 'connected', source: 'platform-native', nativeState: 'CONNECTED' }, suppressedEvents: 0, events: [], ...extra });
  return { bridge, contents, record, account, views, event, emit, ready, payload, messages, states, sent, readOnly: v => { readOnly = v; }, updateChallenge: () => { challenge = sent.at(-1).payload.challenge; return challenge; } };
}
test('两种WA后台账号无当前聊天context也能接独立新消息事件，重复/重传不多响', () => {
  for (const platform of ['whatsapp','whatsapp-pure']) {
    const h = harness(platform);
    h.emit('activity', h.payload({ events: [{ sequence: 1, messageType: 'chat' }, { sequence: 2, messageType: 'ptt' }] }));
    h.emit('activity', h.payload({ events: [{ sequence: 1, messageType: 'chat' }, { sequence: 2, messageType: 'ptt' }] }));
    h.ready(); h.emit('activity', h.payload({ events: [{ sequence: 2, messageType: 'ptt' }, { sequence: 3, messageType: 'image' }] }));
    assert.deepEqual(h.messages.map(m => m.sequence), [1,2,3]); assert.equal(h.states.length, 1); assert.equal(h.record.waActivity.messagesReady, true);
    assert.deepEqual(Object.keys(h.messages[0]).sort(), ['id','messageType','sequence','source']);
  }
});
test('聚合计数、正文、联系人、任意附加字段、伪connected及坏序列都拒绝', () => {
  const h = harness();
  for (const patch of [
    { count: 1 }, { body: 'must never cross' }, { contact: 'must never cross' }, { events: [{ sequence: 1, messageType: 'chat', peer: 'hidden' }] },
    { events: [{ sequence: 2, messageType: 'chat' }, { sequence: 1, messageType: 'chat' }] }, { events: [{ sequence: 1, messageType: 'ciphertext' }] },
    { events: [{ sequence: 0, messageType: 'chat' }] }, { connection: { state: 'connected', source: 'browser-network', nativeState: 'CONNECTED' } },
    { connection: { state: 'connected', source: 'platform-native', nativeState: 'OPENING' } }, { messagesReady: false }, { suppressedEvents: -1 },
    { state: 'waiting', messagesReady: false, reason: 'sync-pending', events: [{ sequence: 1, messageType: 'chat' }] }
  ]) h.emit('activity', h.payload(patch));
  assert.deepEqual(h.messages, []); assert.deepEqual(h.states, []);
});
test('只读、外域、子frame、关闭/删除账号、非WA及旧能力不生效', () => {
  for (const change of [h => h.readOnly(true), h => h.account.isOff = true, h => h.account.platform = 'custom', h => h.views.clear(), h => h.contents.mainFrame.url = 'https://web.whatsapp.com.evil.test/']) {
    const h = harness(); change(h); h.emit('activity', h.payload({ events: [{ sequence: 1, messageType: 'chat' }] })); assert.deepEqual(h.messages, []);
  }
  const h = harness();
  h.emit('activity', h.payload({ events: [{ sequence: 1, messageType: 'chat' }] }), { sender: h.contents, senderFrame: { url: h.contents.mainFrame.url } });
  h.emit('activity', h.payload({ pageToken: 'previous-page-token', events: [{ sequence: 1, messageType: 'chat' }] }));
  h.emit('activity', h.payload({ challenge: 'previous-challenge', events: [{ sequence: 1, messageType: 'chat' }] }));
  assert.deepEqual(h.messages, []);
});
test('新文档nonce在dom-ready后建立，旧ready/旧事件不能越过导航，hash切换不重置', () => {
  const h = harness(), before = h.payload({ events: [{ sequence: 1, messageType: 'chat' }] });
  h.emit('activity', before); h.contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true }); h.emit('activity', before); assert.equal(h.messages.length, 1);
  h.contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false }); h.ready(); h.emit('activity', before); assert.equal(h.messages.length, 1); assert.equal(h.record.waActivity, null);
  h.contents.emit('dom-ready'); const next = h.updateChallenge(); assert.notEqual(next, before.challenge);
  h.emit('activity-ready', { pageToken: before.pageToken, challenge: before.challenge }); h.emit('activity', before); assert.equal(h.messages.length, 1);
  h.ready('next-page-token'); h.emit('activity', h.payload({ pageToken: 'next-page-token', events: [{ sequence: 1, messageType: 'chat' }] })); assert.equal(h.messages.length, 2);
  h.bridge.close(); h.emit('activity', h.payload({ pageToken: 'next-page-token', events: [{ sequence: 2, messageType: 'chat' }] })); assert.equal(h.messages.length, 2);
});
test('原生枚举分清已连接、等待扫码、连接中、超时与缺合同，不能假成功', () => {
  const h = harness();
  for (const [nativeState, state] of [['CONNECTED','connected'],['UNPAIRED','login-required'],['UNPAIRED_IDLE','login-required'],['OPENING','unknown'],['TIMEOUT','offline'],['CONFLICT','offline'],['','unknown']]) {
    h.emit('activity', h.payload({ state: 'waiting', reason: 'sync-pending', messagesReady: false, connection: { state, source: 'platform-native', nativeState } }));
    assert.equal(h.record.waActivity.connection.state, state);
  }
  h.emit('activity', h.payload({ state: 'unavailable', reason: 'event-contract-unavailable', messagesReady: false, connection: { state: 'unknown', source: 'platform-native', nativeState: '' } }));
  assert.equal(h.record.waActivity.state, 'unavailable'); assert.deepEqual(h.messages, []);
});
test('容量失败与Socket连接分别保留；矛盾ready拒绝，新文档nonce恢复且旧事件不补响', () => {
  const h = harness(), oldEvent = h.payload({ events: [{ sequence: 9, messageType: 'chat' }] });
  h.emit('activity', oldEvent); assert.equal(h.messages.length, 1);
  for (const reason of ['dedup-capacity-reached','pending-capacity-reached','event-queue-overflow']) {
    h.emit('activity', h.payload({ state: 'unavailable', reason, messagesReady: false }));
    assert.equal(h.record.waActivity.reason, reason); assert.equal(h.record.waActivity.messagesReady, false);
    assert.equal(h.record.waActivity.connection.state, 'connected');
    h.emit('activity', h.payload({ reason, events: [{ sequence: 10, messageType: 'chat' }] }));
    assert.equal(h.record.waActivity.messagesReady, false); assert.equal(h.messages.length, 1);
  }
  h.contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false }); h.emit('activity', oldEvent);
  h.contents.emit('dom-ready'); h.updateChallenge(); h.ready('refreshed-page-token'); h.emit('activity', oldEvent);
  assert.equal(h.messages.length, 1);
  h.emit('activity', h.payload({ pageToken: 'refreshed-page-token' })); assert.equal(h.record.waActivity.messagesReady, true);
  h.emit('activity', h.payload({ pageToken: 'refreshed-page-token', events: [{ sequence: 1, messageType: 'chat' }] }));
  assert.deepEqual(h.messages.map(value => value.sequence), [9,1]);
});

test('固定类型累计快照可跨漏包差分处理万条到达，重复/旧包不重放且不逐条调用通知',()=>{
  const h=harness();
  const first=h.payload({events:[{sequence:2,messageType:'image',count:1},{sequence:3,messageType:'chat',count:2}]});h.emit('activity',first);h.emit('activity',first);
  assert.equal(h.messages.reduce((sum,value)=>sum+value.count,0),3);assert.equal(h.messages.length,1);assert.deepEqual(h.messages[0].messageTypes,['image','chat']);
  const latest=h.payload({events:[{sequence:9999,messageType:'image',count:2},{sequence:10000,messageType:'chat',count:9998}]});h.emit('activity',latest);h.emit('activity',first);h.emit('activity',latest);
  assert.equal(h.messages.reduce((sum,value)=>sum+value.count,0),10000);assert.equal(h.messages.length,2);assert.equal(h.messages.at(-1).count,9997);
  h.emit('activity',h.payload({state:'waiting',reason:'sync-pending',messagesReady:false,connection:{state:'offline',source:'platform-native',nativeState:'TIMEOUT'},events:latest.events}));
  assert.equal(h.record.waActivity.connection.state,'offline');assert.equal(h.messages.length,2,'A connection-only packet cannot replay cumulative arrivals');
});

test('累计计数拒绝缺类型、倒退、总数/序号不符、重复类型、混合旧格式和额外数据',()=>{
  const h=harness(),valid=[{sequence:1,messageType:'image',count:1},{sequence:2,messageType:'chat',count:1}];h.emit('activity',h.payload({events:valid}));assert.equal(h.messages.length,1);
  for(const events of [
    [{sequence:3,messageType:'chat',count:3}],
    [{sequence:1,messageType:'image',count:1},{sequence:4,messageType:'chat',count:2}],
    [{sequence:2,messageType:'image',count:1},{sequence:3,messageType:'chat',count:2}],
    [{sequence:1,messageType:'image',count:1},{sequence:2,messageType:'image',count:1}],
    [{sequence:1,messageType:'image',count:1},{sequence:3,messageType:'chat',count:2,peer:'private'}],
    [{sequence:3,messageType:'chat'}],
    [{sequence:1,messageType:'image',count:1},{sequence:2,messageType:'chat',count:-1}]
  ])h.emit('activity',h.payload({events}));
  assert.equal(h.messages.length,1);h.emit('activity',h.payload({events:[{sequence:1,messageType:'image',count:1},{sequence:3,messageType:'chat',count:2}]}));assert.equal(h.messages.at(-1).count,1);
});

test('累计frontier在回调前提交，重入同包及重复ready都不能重复通知；新nonce独立重新计数',()=>{
  const h=harness(),payload=h.payload({events:[{sequence:6000,messageType:'chat',count:6000}]});let entered=false;
  const priorState=h.bridge.onState;let stateEntered=false;h.bridge.onState=(record,value)=>{priorState(record,value);if(!stateEntered){stateEntered=true;h.emit('activity',payload);}};
  const callback=h.bridge.onMessage;h.bridge.onMessage=(record,value)=>{callback(record,value);if(!entered){entered=true;h.emit('activity',payload);h.ready();h.emit('activity',payload);}};
  h.emit('activity',payload);assert.equal(h.messages.length,1);assert.equal(h.messages[0].count,6000);
  h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});h.contents.emit('dom-ready');h.updateChallenge();h.ready('next-counter-page');h.emit('activity',h.payload({pageToken:'next-counter-page',events:[{sequence:1,messageType:'chat',count:1}]}));assert.equal(h.messages.length,2);assert.equal(h.messages[1].count,1);
});

test('故障快照携带已确认累计量仍差分交付一次，暂停状态与未确认量不冒充恢复',()=>{
  const h=harness(),packet=h.payload({state:'unavailable',reason:'dedup-storage-unavailable',messagesReady:false,events:[{sequence:3,messageType:'chat',count:3}]});
  h.emit('activity',packet);h.emit('activity',packet);assert.equal(h.messages.length,1);assert.equal(h.messages[0].count,3);assert.equal(h.record.waActivity.state,'unavailable');assert.equal(h.record.waActivity.reason,'dedup-storage-unavailable');
  h.emit('activity',{...packet,events:[{sequence:4,messageType:'chat',count:3}]});assert.equal(h.messages.length,1);
});
