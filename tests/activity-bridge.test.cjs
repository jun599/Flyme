'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), { EventEmitter } = require('node:events');
const { ActivityBridge } = require('../src/activity-bridge.cjs');
function harness(platform = 'whatsapp') {
  const ipcMain = new EventEmitter(), contents = new EventEmitter(), messages = [], states = [], sent = [];
  contents.mainFrame = { url: 'https://web.whatsapp.com/' }; contents.isDestroyed = () => false; contents.loading=false;contents.isLoadingMainFrame=()=>contents.loading; contents.send = (channel, payload) => sent.push({ channel, payload });
  const record = { id: 'public-window', view: { webContents: contents } }, account = { id: record.id, platform, isOff: false }, views = new Map([[record.id, record]]);
  let readOnly = false;
  const bridge = new ActivityBridge({ ipcMain, views, getAccount: () => account, isReadOnly: () => readOnly, onUnreadRefresh: r => messages.push(r.id), onState: (_r, p) => states.push(p) });
  bridge.register(record); const event = { sender: contents, senderFrame: contents.mainFrame };
  const emit = (channel, payload, origin = event) => ipcMain.emit('free:wa:' + channel, origin, payload);
  contents.emit('dom-ready'); let challenge = sent.at(-1).payload.challenge;
  const ready = (pageToken = 'public-page-token') => emit('activity-ready', { pageToken, challenge });
  ready();
  const payload = (extra = {}) => ({ pageToken: 'public-page-token', challenge, source: 'whatsapp-native', state: 'ready', reason: '', connection: { state: 'connected', source: 'platform-native', nativeState: 'CONNECTED' }, unreadRevision: 1, ...extra });
  return { bridge, contents, record, account, views, event, emit, ready, payload, messages, states, sent, readOnly: v => { readOnly = v; }, updateChallenge: () => { challenge = sent.at(-1).payload.challenge; return challenge; } };
}

test('both variants refresh once per accepted revision, never count arrivals',()=>{
 for(const platform of ['whatsapp','whatsapp-pure']){const h=harness(platform);h.emit('activity',h.payload());h.emit('activity',h.payload());h.ready();h.emit('activity',h.payload({unreadRevision:1000}));assert.equal(h.messages.length,2);assert.equal(h.states.length,1);assert.equal(h.record.waActivity.connection.state,'connected');assert.equal('events'in h.record.waActivity,false);}
});
test('reject old counters, private payload, invalid revision and false connected state',()=>{
 const h=harness();for(const patch of [{events:[]},{body:'private'},{unreadRevision:-1},{unreadRevision:1.5},{unreadRevision:Number.MAX_SAFE_INTEGER+1},{connection:{state:'connected',source:'platform-native',nativeState:'OPENING'}},{reason:'dedup-storage-unavailable'},{state:'waiting',reason:''},{state:'unavailable',reason:'sync-pending'}])h.emit('activity',h.payload(patch));assert.deepEqual(h.messages,[]);assert.deepEqual(h.states,[]);
 h.emit('activity',h.payload({unreadRevision:4}));h.emit('activity',h.payload({unreadRevision:3}));assert.equal(h.messages.length,1);
});
test('readonly, origin, frame, closed/removed account, platform and nonce checks remain',()=>{
 for(const change of [h=>h.readOnly(true),h=>h.account.isOff=true,h=>h.account.platform='custom',h=>h.views.clear(),h=>h.contents.mainFrame.url='https://web.whatsapp.com.evil.test/']){const h=harness();change(h);h.emit('activity',h.payload());assert.equal(h.messages.length,0);}
 const h=harness();h.emit('activity',h.payload(),{sender:h.contents,senderFrame:{url:h.contents.mainFrame.url}});h.emit('activity',h.payload({pageToken:'old-page-token'}));h.emit('activity',h.payload({challenge:'old-challenge'}));assert.equal(h.messages.length,0);
});
test('navigation revokes old page; hash navigation and repeated ready cannot reset',()=>{
 const h=harness(),old=h.payload();h.emit('activity',old);h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:true});h.emit('activity',old);assert.equal(h.messages.length,1);
 h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});h.emit('activity',old);assert.equal(h.record.waActivity,null);h.contents.emit('dom-ready');h.updateChallenge();h.ready('next-page-token');h.emit('activity',old);assert.equal(h.messages.length,1);h.emit('activity',h.payload({pageToken:'next-page-token'}));assert.equal(h.messages.length,2);h.bridge.close();h.emit('activity',h.payload({pageToken:'next-page-token',unreadRevision:2}));assert.equal(h.messages.length,2);
});
test('unavailable event contract preserves Socket connection; main-world failure preserves frontier',()=>{
 const h=harness();h.emit('activity',h.payload({unreadRevision:10}));h.emit('activity',h.payload({state:'unavailable',reason:'event-contract-unavailable',unreadRevision:11}));assert.equal(h.record.waActivity.connection.state,'connected');h.emit('activity',h.payload({state:'unavailable',reason:'main-world-unavailable',unreadRevision:0,connection:{state:'unknown',source:'platform-native',nativeState:''}}));assert.equal(h.record.waActivity.reason,'main-world-unavailable');assert.equal(h.messages.length,2);h.emit('activity',h.payload({unreadRevision:12}));assert.equal(h.messages.length,3);
});

test('state callback navigation cannot trigger refresh for a retired registration',()=>{const h=harness();h.bridge.onState=()=>h.bridge.reset(h.record);h.emit('activity',h.payload());assert.equal(h.messages.length,0);});

test('中止导航仅为同一存活文档重发一次新challenge，旧nonce不能恢复权限',()=>{
 const h=harness(),old=h.payload(),count=h.sent.length;
 h.contents.loading=true;h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});
 h.contents.emit('did-stop-loading');assert.equal(h.sent.length,count);h.emit('activity',old);assert.equal(h.messages.length,0);
 h.contents.loading=false;h.contents.emit('did-stop-loading');assert.equal(h.sent.length,count+1);const fresh=h.updateChallenge();assert.notEqual(fresh,old.challenge);
 h.emit('activity-ready',{pageToken:old.pageToken,challenge:old.challenge});h.emit('activity',old);assert.equal(h.messages.length,0);
 h.ready();h.emit('activity',h.payload());assert.equal(h.messages.length,1);h.contents.emit('did-stop-loading');assert.equal(h.sent.length,count+1);
});

test('新文档提交/握手、frame或URL改变、关闭/只读不会走旧文档恢复',()=>{
 for(const change of [h=>{h.contents.mainFrame={url:h.contents.mainFrame.url};},h=>{h.contents.mainFrame.url+='other';},h=>h.contents.emit('did-navigate'),h=>h.contents.emit('dom-ready'),h=>h.bridge.close(),h=>h.readOnly(true),h=>h.account.isOff=true,h=>h.views.clear()]){
  const h=harness();h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});change(h);const count=h.sent.length;h.contents.emit('did-stop-loading');assert.equal(h.sent.length,count);
 }
 const h=harness(),count=h.sent.length;h.contents.emit('did-start-navigation',{isMainFrame:true,isSameDocument:true});h.contents.emit('did-stop-loading');assert.equal(h.sent.length,count);
});
