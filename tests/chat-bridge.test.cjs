'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { ChatBridge } = require('../src/chat-bridge.cjs');

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

test('附言接入诊断只接受当前账号主框架、配置与会话，阶段恢复不伪造发送成功',t=>{
  const h=harness(t);h.account.platform='whatsapp';h.webContents.mainFrame.url='https://web.whatsapp.com/';h.emit('ready',{pageToken:'public-caption-page'});
  const payload={pageToken:h.record.pageToken,configRevision:h.record.chatConfigRevision,conversationKey:h.record.context.conversationKey,phase:'resolve',state:'failed'};
  const count=()=>h.host.filter(item=>item.code==='caption-adapter-resolve').length;
  h.emit('caption-adapter-state',payload);assert.equal(count(),1);assert.equal(h.host.at(-1).stage,'blocked');assert.match(h.host.at(-1).error,/批准附言/);
  for(const change of [{pageToken:'old-page-token'},{configRevision:payload.configRevision-1},{conversationKey:'other-peer'},{phase:'constructor'},{state:'submitted'},{text:'Private caption'}])h.emit('caption-adapter-state',{...payload,...change});
  h.emit('caption-adapter-state',payload,{sender:h.webContents,senderFrame:{url:h.webContents.mainFrame.url}});
  h.select('other-account');h.emit('caption-adapter-state',payload);h.select(h.account.id);
  h.webContents.mainFrame.url='https://untrusted.test/';h.emit('caption-adapter-state',payload);h.webContents.mainFrame.url='https://web.whatsapp.com/';
  assert.equal(count(),1);h.emit('caption-adapter-state',{...payload,state:'ready'});assert.equal(count(),2);assert.equal(h.host.at(-1).stage,'caption-adapter-ready');assert.equal(h.host.at(-1).submitted,undefined);assert.equal(h.host.at(-1).error,undefined);
});

test('Telegram 附言诊断仍按配置平台验证网页路径，关闭账号或只读时不受理',t=>{
  for(const platform of ['telegram-k','telegram-z']){
    const h=harness(t);h.account.platform=platform;h.webContents.mainFrame.url='https://web.telegram.org/'+(platform==='telegram-k'?'k':'a')+'/';h.emit('ready',{pageToken:'public-caption-page'});
    const payload={pageToken:h.record.pageToken,configRevision:h.record.chatConfigRevision,conversationKey:h.record.context.conversationKey,phase:'stage',state:'failed'};
    h.emit('caption-adapter-state',payload);const count=h.host.length;
    h.webContents.mainFrame.url='https://web.telegram.org/'+(platform==='telegram-k'?'a':'k')+'/';h.emit('caption-adapter-state',payload);assert.equal(h.host.length,count);
    h.webContents.mainFrame.url='https://web.telegram.org/'+(platform==='telegram-k'?'k':'a')+'/';h.account.isOff=true;h.emit('caption-adapter-state',payload);h.account.isOff=false;h.settings.readOnlyInspection=true;h.emit('caption-adapter-state',payload);assert.equal(h.host.length,count);
  }
});
function harness(t, translator = async ({ text }) => ({ text: '译文：' + text }), options={}) {
  const ipcMain = new EventEmitter(), handlers = new Map();
  ipcMain.handle = (channel, handler) => handlers.set(channel, handler);
  const guest = [], host = [], calls = [], reports = [], nativeWrites = [],cacheStates=[];
  const account = {
    id: 'account-a', name: '测试账号', platform: 'demo',
    translation: { incoming: true, outgoing: true, from: 'auto', to: 'zh', outgoingTo: 'en', fontSize: 16, fontColor: '#18a058' },
    chatSelectors: { incoming: '', composer: '', send: '' },
    proxy: { username: 'private-user', passwordEncrypted: 'private-proxy-password' }
  };
  const service = { provider: 'google', endpoint: '', model: '', apiKeyEncrypted: 'private-api-key' };
  const settings={historyTranslation:false,pauseTransFromSelf:true,...options.settings};
  const webContents = new EventEmitter();
  Object.assign(webContents, {
    mainFrame: { url: 'https://chat.example.test/' }, destroyed: false,
    isDestroyed() { return this.destroyed; },
    async insertText(text) { nativeWrites.push(text); },
    send(channel, payload) { guest.push({ channel, payload: structuredClone(payload) });if(channel==='free:chat:command'&&['cancel','stage'].includes(payload.action))queueMicrotask(()=>ipcMain.emit('free:chat:command-result',event,{commandId:payload.commandId,ok:true,...(payload.action==='stage'?{staged:true}:{cancelled:true}),submitted:false})); }
  });
  const context={conversationId:'peer-a',conversationKey:'conversation-a',conversationType:'private',reason:''};
  const record = { id: account.id, view: { webContents }, chatRevision: 1,historyBoundary:new Date().setHours(0,0,0,0),context:{...context} };
  const views = new Map([[account.id, record]]);
  let selectedId = account.id;
  const bridge = new ChatBridge({
    ipcMain, views, getAccount: id => { assert.equal(id, account.id); return account; },
    getService: () => service, getSelectedId: () => selectedId,
    translate: input => { calls.push(structuredClone(input)); return translator(input); },
    getSettings:()=>settings,cacheFile:options.cacheFile,getCacheIdentity:options.getCacheIdentity,translateOverride:options.translateOverride,
    send: payload => host.push(structuredClone(payload)), report: value => reports.push(value),onCacheState:error=>cacheStates.push(error)
  });
  const event = { sender: webContents, senderFrame: webContents.mainFrame };
  t.after(async () => {
    bridge.close();await bridge.closeCaches();
    for (const command of bridge.commands.values()) clearTimeout(command.timer);
    bridge.commands.clear();
  });
  return {
    ipcMain, account, service, settings,webContents, record, views, bridge, event, guest, host, calls, reports, nativeWrites,cacheStates,
    select(id) { selectedId = id; },
    invoke(payload, sender = event) { return Promise.resolve().then(() => handlers.get('free:chat:translate')(sender, payload)); },
    insert(payload, sender = event) { return Promise.resolve().then(() => handlers.get('free:chat:insert-text')(sender, payload)); },
    caption(payload,sender=event) {return Promise.resolve().then(()=>handlers.get('free:chat:caption')(sender,payload));},
    emit(name, payload, sender = event) { ipcMain.emit('free:chat:' + name, sender, name==='ready'?{historyBoundary:new Date().setHours(0,0,0,0),...payload}:payload);if(name==='ready'&&sender===event)ipcMain.emit('free:chat:context',sender,context); },
    commands(action) { return guest.filter(item => item.channel === 'free:chat:command' && (!action || item.payload.action === action)).map(item => item.payload); },
    ack(command, ok = true, error) { ipcMain.emit('free:chat:command-result', event, { commandId: command.commandId, ok, error }); },
    async prepare(overrides = {}) {
      await bridge.prepare(record, { pageToken:record.pageToken,text: '待发送的原文', draftId: 'draft-a',conversationId:'peer-a', conversationKey: 'conversation-a', ...overrides });
      return [...bridge.pending.values()].at(-1);
    }
  };
}
const incoming = text => ({ direction: 'incoming', text,timestamp:Math.floor(Date.now()/1000),conversationId:'peer-a',conversationKey:'conversation-a' });

for (const platform of ['whatsapp', 'whatsapp-pure', 'telegram-k', 'telegram-z']) {
  test(platform + ' 群文字草稿只在明确关闭自动删除时保存反向译文', async t => {
    const h = harness(t, async () => ({ text: 'Public test draft' }));
    h.account.platform = platform;
    h.account.translation.group = true;
    h.emit('ready', { pageToken: 'test-group-draft-page' });
    h.record.context.conversationType = 'group';
    const cache = h.bridge.cacheFor(h.record);
    assert.equal((await h.prepare()).stage, 'ready');
    assert.equal(cache.get('en', 'zh', 'Public test draft'), undefined);
    assert.equal((await h.prepare({ groupExpiryDisabled: true })).stage, 'ready');
    assert.equal(cache.get('en', 'zh', 'Public test draft'), '待发送的原文');
  });

  test(platform + ' 限时群消息不复用同文译文，取消只影响原页面对应请求', async t => {
    const { randomUUID } = require('node:crypto');
    const delayed = deferred();
    let serial = 0;
    const h = harness(t, async ({ text }) => text === 'Public delayed body' ? delayed.promise : { text: '译文' + ++serial });
    h.account.platform = platform;
    h.account.translation.group = true;
    h.emit('ready', { pageToken: 'test-group-expiry-page' });
    h.record.context.conversationType = 'group';
    const pageToken = h.record.pageToken;
    const regular = { ...incoming('Public reused text'), pageToken, star: false };
    const temporary = (overrides = {}) => ({ ...regular, ephemeral: true, ephemeralRequestId: randomUUID(), ...overrides });
    assert.equal((await h.invoke(regular)).text, '译文1');
    const originalCacheSize = h.bridge.cache.size;
    const originalCache = h.bridge.cacheFor;
    h.bridge.cacheFor = () => { throw new Error('临时消息不应访问持久缓存'); };
    try {
      assert.equal((await h.invoke(temporary())).text, '译文2');
      assert.equal((await h.invoke(temporary({ retry: true }))).text, '译文3');
      const request = temporary({ text: 'Public delayed body' });
      const pending = h.invoke(request);
      await Promise.resolve();
      h.emit('cancel-ephemeral', { pageToken: 'older-document', ephemeralRequestId: request.ephemeralRequestId });
      assert.equal(h.record.ephemeralTranslations.get(request.ephemeralRequestId).signal.aborted, false);
      const rejected = assert.rejects(pending, /限时消息/);
      h.emit('cancel-ephemeral', request);
      delayed.resolve({ text: '迟到译文' });
      await rejected;
      assert.equal(h.record.ephemeralTranslations.size, 0);
      assert.equal(h.bridge.cache.size, originalCacheSize);
    } finally { h.bridge.cacheFor = originalCache; }
    assert.equal((await h.invoke(regular)).text, '译文1');
    await assert.rejects(h.invoke(temporary({ ephemeral: false })), /限时群消息翻译请求无效/);
  });
}

test('取消导航仅向存活原文档发一次恢复挑战，换新token并继续拒绝旧请求',async t=>{
  const h=harness(t);h.account.platform='telegram-z';h.webContents.isLoading=()=>false;h.emit('ready',{pageToken:'public-before-navigation'});
  h.bridge.beginNavigation(h.record);
  assert.equal(h.bridge.resumeNavigation(h.record),true);
  const request=h.guest.at(-1);assert.equal(request.channel,'free:chat:resume');assert.equal(request.payload.pageToken,'public-before-navigation');
  assert.equal(h.bridge.resumeNavigation(h.record),false);
  h.emit('ready',{pageToken:'public-before-navigation'});assert.equal(h.record.pageToken,'');
  h.emit('ready',{pageToken:'public-after-navigation',resumeChallenge:'wrong-challenge'});assert.equal(h.record.pageToken,'');
  h.emit('ready',{pageToken:'public-after-navigation',resumeChallenge:request.payload.challenge});assert.equal(h.record.pageToken,'public-after-navigation');
  h.emit('ready',{pageToken:'public-before-navigation'});assert.equal(h.record.pageToken,'public-after-navigation');
  await assert.rejects(h.invoke({...incoming('Old request'),pageToken:'public-before-navigation'}),/页面已变化/);
  assert.equal((await h.invoke({...incoming('Current request'),pageToken:'public-after-navigation'})).text,'译文：Current request');
  h.emit('ready',{pageToken:'public-late-navigation',resumeChallenge:request.payload.challenge});assert.equal(h.record.pageToken,'public-after-navigation');
});

test('导航恢复不跨frame、不在加载中执行，新的导航拒绝上一挑战',t=>{
  const h=harness(t);let loading=true;h.webContents.isLoading=()=>loading;h.emit('ready',{pageToken:'public-original-page'});h.bridge.beginNavigation(h.record);
  assert.equal(h.bridge.resumeNavigation(h.record),false);loading=false;const frame=h.webContents.mainFrame;h.webContents.mainFrame={url:frame.url};assert.equal(h.bridge.resumeNavigation(h.record),false);h.webContents.mainFrame=frame;
  assert.equal(h.bridge.resumeNavigation(h.record),true);const first=h.guest.at(-1).payload;
  h.bridge.beginNavigation(h.record);h.emit('ready',{pageToken:'public-late-resume',resumeChallenge:first.challenge});assert.equal(h.record.pageToken,'');
  assert.equal(h.bridge.resumeNavigation(h.record),true);assert.notEqual(h.guest.at(-1).payload.challenge,first.challenge);
  h.views.clear();assert.equal(h.bridge.resumeNavigation(h.record),false);
});

for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])test(`${platform} 接收 IPC 优先级贯通：手动重试、新来信、今日历史；不改变历史规则`,async t=>{
  const started=[],ops=new Map();
  const h=harness(t,({text})=>{started.push(text);const op=deferred();ops.set(text,op);return op.promise;});
  h.account.platform=platform;h.settings.historyTranslation=true;h.emit('ready',{pageToken:'public-priority-page'});
  const queue=h.bridge.translationQueue;queue.limit=1;queue.receivingLimit=1;
  const gate=deferred(),blocked=queue.run({},'incoming',()=>gate.promise);
  const message=(text,extra={})=>h.invoke({...incoming(text),pageToken:h.record.pageToken,star:false,newArrival:false,...extra});
  const history=message('Public same-day history'),fresh=message('Public new arrival',{newArrival:true}),manual=message('Public explicit retry',{retry:true});
  await new Promise(setImmediate);assert.equal(started.length,0);gate.resolve();await blocked;
  assert.deepEqual(started,['Public explicit retry']);ops.get(started.at(-1)).resolve({text:'公开手译结果'});await manual;
  assert.deepEqual(started,['Public explicit retry','Public new arrival']);ops.get(started.at(-1)).resolve({text:'公开来信结果'});await fresh;
  assert.deepEqual(started,['Public explicit retry','Public new arrival','Public same-day history']);ops.get(started.at(-1)).resolve({text:'公开历史结果'});await history;
  const metrics=queue.metrics();assert.equal(metrics.manual.completed,1);assert.equal(metrics.new.completed,1);assert.equal(metrics.history.completed,2);
  await assert.rejects(message('Public invalid arrival',{newArrival:'true'}),/新消息标志/);
});

test('生产配置传递已验证的当前会话类型，语音仅附独立布尔开关且不改变文字设置',t=>{
  const h=harness(t);h.bridge.getVoiceSettings=()=>({voiceEnabled:true,voiceAuto:true});
  h.emit('ready',{pageToken:'public-contract-page'});
  const latest=()=>h.guest.findLast(item=>item.channel==='free:chat:config').payload;
  assert.equal(latest().conversationType,'private');assert.equal(latest().settings.voiceEnabled,true);assert.equal(latest().settings.voiceAuto,true);
  assert.equal(latest().accountGroupTranslation,false);h.account.translation.group=true;h.bridge.configure(h.record);assert.equal(latest().accountGroupTranslation,true);h.account.translation.group=false;
  const textSettings=JSON.stringify(h.bridge.getSettings());
  h.emit('context',{conversationId:'peer-a',conversationKey:'conversation-a',conversationType:'group'});assert.equal(latest().conversationType,'group');assert.equal(latest().contextOnly,true);
  h.emit('context',{conversationId:'peer-a',conversationKey:'conversation-a',conversationType:'unverified-kind'});assert.equal(latest().conversationType,'unknown');
  h.account.chatSettings={'peer-a':{kind:'private'}};h.bridge.configure(h.record);assert.equal(h.record.context.conversationType,'unknown');assert.equal(latest().conversationType,'private');assert.equal(h.bridge.contextPolicy(h.record,incoming('Public effective private')).incoming,true);
  h.account.chatSettings['peer-a'].kind='group';h.bridge.configure(h.record);assert.equal(latest().conversationType,'group');assert.throws(()=>h.bridge.contextPolicy(h.record,incoming('Public effective group')),/群组翻译尚未开启/);
  h.emit('context',{conversationId:'peer-a',conversationKey:'conversation-a',conversationType:'private'});assert.equal(latest().conversationType,'private','known native kind takes priority over an old override');
  h.record.context=null;h.bridge.configure(h.record);assert.equal(latest().conversationType,'unknown');assert.equal(JSON.stringify(h.bridge.getSettings()),textSettings);
  assert.doesNotMatch(JSON.stringify(latest()),/private-api-key|private-proxy-password|endpoint|audioModel|apiKeyEncrypted/);
});

test('媒体预览失败通知保留准备／未提交／结果未明区别，不接收网页私密错误正文',t=>{
  const h=harness(t);h.emit('ready',{pageToken:'fixture-page-token'});h.emit('caption-attempt',{pageToken:'fixture-page-token',conversationId:'peer-a',conversationKey:'conversation-a',attemptId:'public-caption-attempt'});h.host.length=0;
  const cases=[['caption-prepare-failed',/原附件和附言已保留/],['caption-native-not-submitted',/未提交/],['caption-native-uncertain',/不要直接重复发送/]];
  for(const [code,reason]of cases){h.emit('blocked-send',{pageToken:'fixture-page-token',conversationId:'peer-a',conversationKey:'conversation-a',attemptId:'public-caption-attempt',code,text:'private caption fixture',error:'private native error fixture'});const notice=h.host.at(-1);assert.equal(notice.code,code);assert.equal(notice.attemptId,'public-caption-attempt');assert.equal(notice.conversationKey,'conversation-a');assert.match(notice.error,reason);assert.doesNotMatch(JSON.stringify(notice),/private caption fixture|private native error fixture/);}
  assert.equal(h.host.length,cases.length);
});

test('新媒体尝试只传有限身份，不执行发送；错误绑定本次尝试，旧批次晚结果不能覆盖',t=>{
  const h=harness(t);h.emit('ready',{pageToken:'public-caption-page'});
  const start={pageToken:h.record.pageToken,conversationId:'peer-a',conversationKey:'conversation-a',attemptId:'public-caption-first'};
  const failure={...start,code:'caption-native-uncertain'};
  h.emit('blocked-send',failure);assert.deepEqual(h.host,[],'无当前尝试不接受孤立媒体错误');
  h.emit('caption-attempt',start);assert.equal(h.host.length,1);assert.deepEqual(h.host[0],{stage:'caption-attempt',accountId:h.account.id,conversationId:'peer-a',conversationKey:'conversation-a',attemptId:start.attemptId});
  h.emit('caption-attempt',start);assert.equal(h.host.length,1,'重复start不能重新清除同一次错误');
  h.emit('blocked-send',failure);assert.equal(h.host.at(-1).code,'caption-native-uncertain');
  const next={...start,attemptId:'public-caption-second'};h.emit('caption-attempt',next);const count=h.host.length;
  for(const payload of [failure,{...failure,attemptId:undefined},{...failure,attemptId:next.attemptId,pageToken:'obsolete-page'},{...failure,attemptId:next.attemptId,conversationKey:'other-chat'}])h.emit('blocked-send',payload);
  assert.equal(h.host.length,count);h.emit('blocked-send',{...failure,attemptId:next.attemptId});assert.equal(h.host.length,count+1);assert.equal(h.host.at(-1).attemptId,next.attemptId);
  assert.equal(h.bridge.pending.size,0);assert.equal(h.calls.length,0);assert.equal(h.commands().length,0);
});

test('媒体失败原因只接受固定分类，分别说明预览保留、重选附件和结果未明',t=>{
  const h=harness(t);h.emit('ready',{pageToken:'public-caption-page'});
  const scope={pageToken:h.record.pageToken,conversationId:'peer-a',conversationKey:'conversation-a',attemptId:'public-caption-attempt'};h.emit('caption-attempt',scope);h.host.length=0;
  const reasons={'account-changed':'账号','target-changed':'目标','session-changed':'连接','media-changed':'附件','native-entry-changed':'原生发送入口','config-changed':'设置','caption-changed':'附言','translation-failed':'翻译','chinese-prohibited':'汉字','invalid-caption':'格式'};
  for(const [reason,text] of Object.entries(reasons)){
    h.emit('blocked-send',{...scope,code:'caption-native-not-submitted',reason,error:'private-native-error',text:'private-caption'});
    const notice=h.host.at(-1);assert.equal(notice.reason,reason);assert.match(notice.error,new RegExp(text));assert.match(notice.error,/未提交.*重新选择附件/);assert.doesNotMatch(notice.error,/已保留|private/);
  }
  h.emit('blocked-send',{...scope,code:'caption-prepare-failed',reason:'translation-failed'});assert.match(h.host.at(-1).error,/翻译未完成.*原附件和附言已保留/);
  h.emit('blocked-send',{...scope,code:'caption-native-uncertain',reason:'session-changed'});assert.match(h.host.at(-1).error,/结果未明.*连接.*核对聊天记录.*不要直接重复发送/);assert.doesNotMatch(h.host.at(-1).error,/未提交|已保留/);
  const count=h.host.length;for(const reason of ['',null,2,{},'constructor','private-server-error','x'.repeat(500)])h.emit('blocked-send',{...scope,code:'caption-native-not-submitted',reason});assert.equal(h.host.length,count);
  h.emit('blocked-send',{...scope,code:'caption-native-not-submitted'});assert.equal(h.host.length,count+1);assert.match(h.host.at(-1).error,/校验失败.*未提交/);assert.equal(Object.hasOwn(h.host.at(-1),'reason'),false);
  assert.equal(h.calls.length,0);assert.equal(h.commands().length,0);
});

test('媒体尝试拒绝旧页面、对象、其他frame、非选中账号和多余字段，导航或上下文变化清单槽',t=>{
  const h=harness(t);h.emit('ready',{pageToken:'public-caption-page'});const payload={pageToken:h.record.pageToken,conversationId:'peer-a',conversationKey:'conversation-a',attemptId:'public-caption-attempt'};
  for(const invalid of [null,[],{...payload,text:'public-unwanted-body'},{...payload,attemptId:''},{...payload,attemptId:'x'.repeat(101)},{...payload,attemptId:2},{...payload,pageToken:'obsolete-page'},{...payload,conversationId:'another-peer'},{...payload,conversationKey:'another-chat'}])h.emit('caption-attempt',invalid);
  h.emit('caption-attempt',payload,{sender:h.webContents,senderFrame:{url:'https://fixture.invalid/frame'}});
  h.emit('caption-attempt',payload,{sender:{mainFrame:{}},senderFrame:{}});
  h.select('other-account');h.emit('caption-attempt',payload);h.select(h.account.id);assert.deepEqual(h.host,[]);assert.equal(h.record.captionAttempt,null);
  h.emit('caption-attempt',payload);assert.equal(h.record.captionAttempt.id,payload.attemptId);
  h.emit('context',{conversationId:'peer-b',conversationKey:'conversation-b',conversationType:'private'});assert.equal(h.record.captionAttempt,null);
  h.emit('context',{conversationId:'peer-a',conversationKey:'conversation-a',conversationType:'private'});h.emit('caption-attempt',payload);h.bridge.beginNavigation(h.record);assert.equal(h.record.captionAttempt,null);
  h.emit('ready',{pageToken:'public-caption-next-page'});assert.equal(h.record.captionAttempt,null);const before=h.host.length;h.emit('blocked-send',{...payload,code:'caption-native-not-submitted'});assert.equal(h.host.length,before);
});

for(const platform of ['telegram-k','telegram-z'])test(platform+' 本人展示翻译使用对方语言到我方语言，保留总开关、历史、对象及页面约束',async t=>{
  const h=harness(t);h.account.platform=platform;h.account.translation.from='es';h.account.translation.outgoingTo='en';h.account.translation.to='zh';h.emit('ready',{pageToken:'telegram-self-page'});
  const payload={...incoming('Public own native Telegram message'),direction:'self',pageToken:h.record.pageToken};
  assert.equal((await h.invoke(payload)).text,'译文：Public own native Telegram message');assert.equal(h.calls[0].from,'en');assert.equal(h.calls[0].to,'zh');
  await assert.rejects(h.invoke({...payload,pageToken:'obsolete-page'}),/页面已变化/);
  await assert.rejects(h.invoke({...payload,conversationKey:'another-peer'}),/聊天对象已变化/);
  h.account.translation.incoming=false;assert.equal((await h.invoke({...payload,text:'Public switched off own text',retry:true})).code,-777);assert.equal(h.calls.length,1);
  h.account.translation.incoming=true;assert.equal((await h.invoke({...payload,text:'Public own historical text',timestamp:Math.floor(h.record.historyBoundary/1000)-1})).code,-888);assert.equal(h.calls.length,1);
  h.settings.historyTranslation=true;assert.equal((await h.invoke({...payload,text:'Public enabled own history',timestamp:Math.floor(h.record.historyBoundary/1000)-1})).text,'译文：Public enabled own history');
});

test('旧DOM来信事件不再生成本地消息总数或绕过平台未读',t=>{
  const h=harness(t),refreshes=[];h.bridge.onUnreadRefresh=record=>refreshes.push(record.id);h.emit('ready',{pageToken:'fixture-page-token'});
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z','demo']){
    h.account.platform=platform;h.emit('new-message',{conversationId:'peer-a',conversationKey:'conversation-a',preview:'Public fixture text'});
  }
  assert.deepEqual(refreshes,[]);
});

const nativePayload=(command,text=command.text)=>({commandId:command.commandId,pageToken:command.pageToken,conversationKey:command.conversationKey,text});

test('原生编辑只服务活跃host命令，首次文本匹配、有限恢复且仍须guest回执',async t=>{
  const h=harness(t);h.emit('ready',{pageToken:'fixture-page-token'});const request=await h.prepare();
  const operation=h.bridge.confirm({requestId:request.id,action:'fill',text:'Approved text'}),command=h.commands('fill').at(-1);
  assert.equal(command.pageToken,'fixture-page-token');assert.equal(command.conversationKey,'conversation-a');
  await assert.rejects(h.insert(nativePayload(command,'Unapproved replacement')),/批准命令/);
  assert.deepEqual(h.nativeWrites,[]);
  assert.deepEqual(await h.insert(nativePayload(command)),{ok:true});
  assert.equal(h.bridge.commands.has(command.commandId),true,'原生写入成功不能替代guest校验回执');
  assert.deepEqual(await h.insert(nativePayload(command,'')),{ok:true});
  await assert.rejects(h.insert(nativePayload(command,'third write')),/次数/);
  assert.deepEqual(h.nativeWrites,['Approved text','']);
  h.ack(command);assert.deepEqual(await operation,{ok:true});
  await assert.rejects(h.insert(nativePayload(command)),/失效/);
  assert.equal(h.commands('send').length,0);
});

test('原生编辑拒绝非主frame、旧token、错命令/账号/对象/修订和额外能力字段',async t=>{
  const h=harness(t);h.emit('ready',{pageToken:'fixture-page-token'});const request=await h.prepare();
  const operation=h.bridge.confirm({requestId:request.id,action:'fill',text:'Approved'}),command=h.commands('fill').at(-1),payload=nativePayload(command);
  for(const invalid of [{...payload,pageToken:'old-page-token'},{...payload,commandId:'unknown-command'},{...payload,conversationKey:'other-chat'},{...payload,text:1},{...payload,text:'x'.repeat(12001)},{...payload,url:'https://not-allowed.invalid/'},{...payload,apiKey:'not-allowed'}])await assert.rejects(h.insert(invalid));
  await assert.rejects(h.insert(payload,{sender:h.webContents,senderFrame:{}}),/无权/);
  const other={mainFrame:{}};await assert.rejects(h.insert(payload,{sender:other,senderFrame:other.mainFrame}),/无权/);
  const active=h.bridge.commands.get(command.commandId);
  for(const [object,key,value] of [[h.record,'pageToken','different-page'],[h.record,'chatRevision',h.record.chatRevision+1],[h.record,'contextRevision',(h.record.contextRevision??0)+1],[h.record.context,'conversationKey','different-chat'],[active,'accountId','different-account'],[active,'action','get-context']]){
    const original=object[key];object[key]=value;await assert.rejects(h.insert(payload),/失效/);object[key]=original;
  }
  h.select(null);await assert.rejects(h.insert(payload),/失效/);h.select(h.account.id);
  h.webContents.destroyed=true;await assert.rejects(h.insert(payload),/无权/);h.webContents.destroyed=false;
  const native=h.webContents.insertText;delete h.webContents.insertText;await assert.rejects(h.insert(payload),/不支持/);h.webContents.insertText=native;
  assert.deepEqual(h.nativeWrites,[]);assert.equal(active.insertAttempts,undefined);
  await h.insert(payload);h.ack(command);await operation;
  assert.deepEqual(h.nativeWrites,['Approved']);
});

test('追加草稿仅接受host片段后缀，取消可恢复不同于辅助输入的原网站草稿',async t=>{
  const h=harness(t);h.emit('ready',{pageToken:'fixture-page-token'});
  const filling=h.bridge.contextCommand(h.account.id,'fill-draft',' approved suffix','conversation-a'),fill=h.commands('fill-draft').at(-1);
  await assert.rejects(h.insert(nativePayload(fill,'approved elsewhere')),/批准命令/);
  assert.deepEqual(await h.insert(nativePayload(fill,'Existing website draft approved suffix')),{ok:true});
  h.ack(fill);await filling;
  const request=await h.prepare();
  h.webContents.send=(channel,payload)=>h.guest.push({channel,payload});
  const cancelling=h.bridge.confirm({requestId:request.id,action:'cancel'}),cancel=h.commands('cancel').at(-1);
  assert.deepEqual(await h.insert(nativePayload(cancel,'Original website draft, not auxiliary source')),{ok:true});
  h.ack(cancel);await cancelling;
  assert.deepEqual(h.nativeWrites,['Existing website draft approved suffix','Original website draft, not auxiliary source']);
  assert.equal(h.commands('send').length,0);
});

test('原生编辑等待Promise、拒绝并发；失败不重试且只剩一次同命令恢复',async t=>{
  const h=harness(t);h.emit('ready',{pageToken:'fixture-page-token'});const request=await h.prepare();
  const operation=h.bridge.confirm({requestId:request.id,action:'fill',text:'Approved'}),command=h.commands('fill').at(-1),native=deferred();
  let calls=0;h.webContents.insertText=()=>{calls++;return native.promise;};
  const writing=h.insert(nativePayload(command)),failed=assert.rejects(writing,/native failed/);await Promise.resolve();await Promise.resolve();
  assert.equal(calls,1);await assert.rejects(h.insert(nativePayload(command)),/并发/);
  native.reject(new Error('native failed'));await failed;assert.equal(calls,1);
  h.webContents.insertText=async text=>{calls++;h.nativeWrites.push(text);};
  await h.insert(nativePayload(command,'Restored draft'));await assert.rejects(h.insert(nativePayload(command,'')),/次数/);
  assert.equal(calls,2);h.ack(command);await operation;
});

test('原生Promise迟到时账号、页面、对象或command变化不能报告写入成功',async t=>{
  for(const changed of ['selected','page','context','command'])await t.test(changed,async t=>{
    const h=harness(t);h.emit('ready',{pageToken:'fixture-page-token'});const request=await h.prepare();
    const operation=h.bridge.confirm({requestId:request.id,action:'fill',text:'Approved'}),command=h.commands('fill').at(-1),active=h.bridge.commands.get(command.commandId),native=deferred(),contextRevision=h.record.contextRevision??0;
    h.webContents.insertText=()=>native.promise;
    const writing=h.insert(nativePayload(command)),rejected=assert.rejects(writing,/变化/);await Promise.resolve();await Promise.resolve();
    if(changed==='selected')h.select(null);
    if(changed==='page')h.record.pageToken='new-page-token';
    if(changed==='context')h.record.contextRevision=contextRevision+1;
    if(changed==='command')h.bridge.commands.delete(command.commandId);
    native.resolve();await rejected;
    h.select(h.account.id);h.record.pageToken='fixture-page-token';h.record.contextRevision=contextRevision;h.bridge.commands.set(command.commandId,active);
    h.ack(command,false,'late native result rejected');await assert.rejects(operation,/late native/);
    assert.equal(h.bridge.pending.size,1);assert.equal(h.commands('send').length,0);
  });
});

test('同账号不同活跃命令不可交叠原生写入，拒绝时不消耗次数也不排队重试',async t=>{
  const h=harness(t);h.emit('ready',{pageToken:'fixture-page-token'});
  const first=h.bridge.contextCommand(h.account.id,'fill-draft',' first','conversation-a'),firstCommand=h.commands('fill-draft').at(-1);
  const second=h.bridge.contextCommand(h.account.id,'fill-draft',' second','conversation-a'),secondCommand=h.commands('fill-draft').at(-1),native=deferred();
  let calls=0;h.webContents.insertText=()=>{calls++;return native.promise;};
  const writing=h.insert(nativePayload(firstCommand,'Existing first'));await Promise.resolve();await Promise.resolve();
  await assert.rejects(h.insert(nativePayload(secondCommand,'Existing second')),/其他命令并发/);
  assert.equal(calls,1);assert.equal(h.bridge.commands.get(secondCommand.commandId).insertAttempts,undefined);
  native.resolve();await writing;h.ack(firstCommand);await first;await Promise.resolve();
  assert.equal(calls,1,'被拒绝的命令不能排队或自动重试');
  h.webContents.insertText=async text=>{calls++;h.nativeWrites.push(text);};
  await h.insert(nativePayload(secondCommand,'Existing second'));h.ack(secondCommand);await second;
  assert.equal(calls,2);assert.deepEqual(h.nativeWrites,['Existing second']);
});

test('客体发送阻塞反馈只映射固定原因，不建立请求或上传正文',async t=>{
  const h=harness(t);h.emit('ready',{pageToken:'fixture-page-token'});
  const codes=['composer-unavailable','send-control-unavailable','unidentified-conversation','conversation-conflict','conversation-unavailable','context-loading','group-disabled','draft-too-long','translation-unavailable'];
  for(const code of codes)h.emit('blocked-send',{pageToken:'fixture-page-token',code,conversationId:'peer-a',conversationKey:'conversation-a',text:'fixture-body-must-not-leak',error:'fixture-private-error'});
  assert.equal(h.host.length,codes.length);
  assert.deepEqual(h.host.map(event=>event.code),codes);
  for(const event of h.host){assert.equal(event.stage,'blocked');assert.equal(event.accountId,h.account.id);assert.deepEqual(Object.keys(event).sort(),['accountId','code','conversationId','conversationKey','error','stage']);assert.equal(event.conversationId,'peer-a');assert.equal(event.conversationKey,'conversation-a');assert.ok(event.error.length>0);}
  assert.doesNotMatch(JSON.stringify(h.host),/fixture-body|fixture-private|page-token/);
  assert.equal(h.bridge.pending.size,0);assert.equal(h.calls.length,0);assert.equal(h.commands().length,0);
  h.record.context={conversationId:'',conversationKey:'',conversationType:'unknown'};
  h.emit('blocked-send',{pageToken:'fixture-page-token',code:'unidentified-conversation',conversationId:'',conversationKey:''});
  assert.equal(h.host.length,codes.length+1);assert.equal(h.host.at(-1).code,'unidentified-conversation');assert.equal(h.calls.length,0);
});

test('旧页面、其他frame或账号及不匹配对象的阻塞反馈不可显示成当前发送错误',async t=>{
  const h=harness(t),payload={pageToken:'fixture-page-token',code:'unidentified-conversation',conversationId:'peer-a',conversationKey:'conversation-a'};
  h.emit('ready',{pageToken:payload.pageToken});
  for(const input of [{...payload,pageToken:'old-page-token'},{...payload,conversationId:'other-peer'},{...payload,conversationKey:'other-key'},{...payload,code:'preparation-failed'},{...payload,code:'unknown-code'}])h.emit('blocked-send',input);
  h.emit('blocked-send',payload,{sender:h.webContents,senderFrame:{url:'https://fixture.invalid/frame'}});
  h.emit('blocked-send',payload,{sender:{mainFrame:{}},senderFrame:{}});
  h.select('other-account');h.emit('blocked-send',payload);h.select(h.account.id);
  h.bridge.beginNavigation(h.record);h.emit('blocked-send',payload);
  h.emit('ready',{pageToken:'fresh-page-token'});h.emit('blocked-send',payload);
  assert.deepEqual(h.host,[]);assert.equal(h.calls.length,0);assert.equal(h.bridge.pending.size,0);
  h.emit('blocked-send',{...payload,pageToken:'fresh-page-token'});assert.equal(h.host.length,1);
});

test('准备阶段拒绝产生可展示的固定blocked反馈，切账号后不显示旧错误',async t=>{
  const h=harness(t),payload={text:'fixture-private-draft',draftId:'',conversationId:'peer-a',conversationKey:'conversation-a'};
  h.emit('prepare-send',payload);await new Promise(setImmediate);
  assert.equal(h.host.length,1);assert.equal(h.host[0].stage,'blocked');assert.equal(h.host[0].code,'preparation-failed');assert.ok(h.host[0].error.includes('草稿已保留'));assert.equal(Object.hasOwn(h.host[0],'requestId'),false);
  assert.doesNotMatch(JSON.stringify(h.host),/fixture-private-draft/);assert.equal(h.bridge.pending.size,0);assert.equal(h.calls.length,0);
  h.emit('prepare-send',payload);h.select('other-account');await new Promise(setImmediate);assert.equal(h.host.length,1);
});

test('中文源无汉字按原规则跳过API并规范标点，仍须确认及客体回执',async t=>{
  const h=harness(t);h.account.translation.prohibitChinese=true;h.service.provider='none';
  const request=await h.prepare({text:'Hello，world！【ok】（v1）；“test”？'});
  assert.equal(h.calls.length,0);assert.equal(request.stage,'ready');assert.equal(request.text,'Hello,world![ok](v1);"test"?');assert.equal(request.translationRule,'source-zh-no-han');
  assert.equal(h.host.at(-1).translationRule,'source-zh-no-han');assert.equal(h.commands('send').length,0);
  await assert.rejects(h.bridge.confirm({requestId:request.id,action:'send',text:'Edited 中文'}),/汉字/);
  const send=h.bridge.confirm({requestId:request.id,action:'send'});let finished=false;send.then(()=>{finished=true;});await Promise.resolve();assert.equal(finished,false);assert.equal(h.bridge.pending.has(request.id),true);
  h.ack(h.commands('send').at(-1));assert.deepEqual(await send,{ok:true});assert.equal(h.bridge.pending.size,0);
  const automatic=harness(t);automatic.bridge.getSettings=()=>({confirmSend:false});automatic.service.provider='none';
  const preparation=automatic.prepare({text:'Hello！'});let prepared=false;preparation.then(()=>{prepared=true;});await new Promise(setImmediate);
  assert.equal(prepared,false);assert.equal(automatic.calls.length,0);assert.equal(automatic.commands('send').length,1);assert.equal(automatic.host.some(event=>event.stage==='sent'),false);
  automatic.ack(automatic.commands('send')[0]);await preparation;assert.equal(automatic.host.at(-1).stage,'sent');assert.equal(automatic.host.at(-1).translationRule,'source-zh-no-han');
});

test('含汉字或非中文源仍走服务，跳过规则不绕过取消与会话保护',async t=>{
  for(const [source,text]of [['zh','Hello 中文'],['en','Hello，world！']]){
    const h=harness(t);h.account.translation.to=source;const request=await h.prepare({text});assert.equal(h.calls.length,1);assert.equal(request.translationRule,undefined);
  }
  const h=harness(t),request=await h.prepare({text:'123 😀'});assert.equal(h.calls.length,0);h.record.context.conversationKey='different-key';await assert.rejects(h.bridge.confirm({requestId:request.id,action:'send'}),/聊天对象/);assert.equal(h.commands('send').length,0);
  await h.bridge.confirm({requestId:request.id,action:'cancel'});assert.equal(h.bridge.pending.size,0);assert.equal(h.host.at(-1).stage,'cancelled');
});

test('群组关闭、未知类型及不匹配会话都在宿主阻止API，显式私聊覆盖才恢复',async t=>{
  const h=harness(t);
  h.record.context.conversationType='group';
  assert.deepEqual(await h.invoke(incoming('private text')),{code:-777,manual:'received',text:''});
  h.record.context.conversationType='unknown';
  await assert.rejects(h.invoke(incoming('private text')),/类型/);
  h.record.context.conversationType='private';
  await assert.rejects(h.invoke({...incoming('late'),conversationId:'other'}),/变化/);
  assert.equal(h.calls.length,0);
  h.record.context.conversationType='unknown';h.account.chatSettings={'peer-a':{kind:'private'}};
  await h.invoke(incoming('explicit private'));
  assert.equal(h.calls.length,1);
  for(const kind of ['group','channel']) {
    h.record.context.conversationType=kind;
    assert.deepEqual(await h.invoke(incoming('Known group with stale private override')),{code:-777,manual:'received',text:''});
    assert.throws(()=>h.bridge.contextPolicy(h.record,incoming('smart reply gate')),/群组/);
  }
  assert.equal(h.calls.length,1);
});
test('插入草稿只发fill命令，聊天变化后回执不得假成功',async t=>{
  const h=harness(t);
  const fill=h.bridge.contextCommand(h.account.id,'fill-draft','A quick reply','conversation-a');
  const command=h.commands('fill-draft').at(-1);assert.equal(command.text,'A quick reply');h.ack(command);await fill;
  assert.equal(h.commands('send').length,0);
  const stale=h.bridge.contextCommand(h.account.id,'fill-draft','old text','conversation-a');
  const next=h.commands('fill-draft').at(-1);h.emit('context',{conversationId:'peer-b',conversationKey:'conversation-b',conversationType:'private'});h.ack(next);
  await assert.rejects(stale,/变化/);
});
test('页面清译文不绑定聊天对象，但草稿操作仍随聊天变化失效',async t=>{
  const h=harness(t);h.emit('ready',{pageToken:'public-clear-page'});
  const clear=h.bridge.contextCommand(h.account.id,'clear-translations'),command=h.commands('clear-translations').at(-1);
  const filling=h.bridge.contextCommand(h.account.id,'fill-draft','public draft','conversation-a'),rejected=assert.rejects(filling,/变化/);
  h.emit('context',{conversationId:'peer-b',conversationKey:'conversation-b',conversationType:'private'});
  h.emit('command-result',{commandId:command.commandId,pageToken:command.pageToken,ok:true});
  assert.equal((await clear).ok,true);await rejected;assert.equal(h.nativeWrites.length,0);
});

test('页面清译文只接受原账号主frame及同一页面代次的回执',async t=>{
  const h=harness(t);h.emit('ready',{pageToken:'public-clear-page'});
  const clear=h.bridge.contextCommand(h.account.id,'clear-translations'),command=h.commands('clear-translations').at(-1),rejected=assert.rejects(clear,/页面/);
  h.emit('command-result',{commandId:command.commandId,pageToken:command.pageToken,ok:true},{sender:h.webContents,senderFrame:{}});assert.equal(h.bridge.commands.size,1);
  h.emit('command-result',{commandId:command.commandId,pageToken:'different-page-token',ok:true});await rejected;
});

test('全局清缓存跳过未ready网页；一个网页超时仍清其余网页并明确部分失败',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const h=harness(t);h.emit('ready',{pageToken:'public-clear-page'});
  const commands=[];
  const other={id:'other',pageToken:'public-other-page',chatRevision:1,context:null,view:{webContents:{mainFrame:{},isDestroyed:()=>false,send(channel,payload){commands.push({channel,payload});queueMicrotask(()=>h.emit('command-result',{commandId:payload.commandId,pageToken:payload.pageToken,ok:true},{sender:this,senderFrame:this.mainFrame}));}}}};
  h.views.set(other.id,other);h.views.set('loading',{id:'loading',view:{webContents:{isDestroyed:()=>false,send(){assert.fail('Unready page has no translations to clear');}}}});
  h.bridge.getAccount=id=>({id,name:id==='other'?'公开账号B':'公开账号A'});
  const clearing=h.bridge.clearPageTranslations(),rejected=assert.rejects(clearing,/本地翻译缓存已清空.*1.*公开账号A.*未确认/);
  await new Promise(setImmediate);assert.equal(commands.length,1,'a stalled first page must not block other pages');
  t.mock.timers.tick(8000);await rejected;assert.equal(h.bridge.commands.size,0);
});

test('全局清缓存期间旧网页导航无需等待旧回执，报告未确认且不清除新页面',async t=>{
  const h=harness(t);h.emit('ready',{pageToken:'public-clear-page'});
  const clearing=h.bridge.clearPageTranslations();assert.equal(h.commands('clear-translations').length,1);
  h.bridge.beginNavigation(h.record);h.emit('ready',{pageToken:'public-next-page'});assert.equal((await clearing).pendingPageCount,1);
  assert.equal(h.commands('clear-translations').length,1);assert.equal(h.bridge.commands.size,0);
});

test('全局清缓存未ready页面不等待8秒，结果明确不是已清网页译文',async t=>{
  const h=harness(t);assert.deepEqual(await h.bridge.clearPageTranslations(),{pendingPageCount:1});assert.equal(h.commands().length,0);
});

test('页面清译文超时明确指向译文，不提示草稿错误',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});const h=harness(t);h.emit('ready',{pageToken:'public-clear-page'});
  const rejected=assert.rejects(h.bridge.contextCommand(h.account.id,'clear-translations'),error=>/译文.*超时/.test(error.message)&&!error.message.includes('草稿'));
  t.mock.timers.tick(8000);await rejected;
});

test('动态提示使用独立账号作用域，不借用上一次聊天；严格验证来源和修订',t=>{
  const h=harness(t);h.account.platform='whatsapp';h.account.translation.prohibitChinese=false;h.webContents.mainFrame.url='https://web.whatsapp.com/';
  h.bridge.getTranslation=()=>({...h.account.translation,prohibitChinese:true});h.emit('ready',{pageToken:'public-status-page'});
  const config=h.guest.filter(value=>value.channel==='free:chat:config').at(-1).payload;assert.equal(config.accountProhibitChinese,false,'聊天单独禁中文不能成为动态的账号总设置');
  h.account.translation.prohibitChinese=true;h.bridge.configure(h.record);assert.equal(h.guest.filter(value=>value.channel==='free:chat:config').at(-1).payload.accountProhibitChinese,true);
  h.record.context=null;
  const payload={pageToken:h.record.pageToken,configRevision:h.record.chatConfigRevision,code:'chinese-prohibited'},before=h.host.length;
  h.emit('status-blocked',payload);assert.equal(h.host.length,before+1);assert.equal(h.host.at(-1).stage,'status-blocked');assert.match(h.host.at(-1).error,/动态附言含汉字/);assert.equal(h.host.at(-1).conversationKey,undefined);
  const malformed=[{...payload,code:'private-key'},{...payload,text:'private body'},{...payload,pageToken:'old-page'},{...payload,configRevision:payload.configRevision-1}];
  for(const candidate of malformed)h.emit('status-blocked',candidate);
  h.select('other');h.emit('status-blocked',payload);h.select(h.account.id);
  h.account.isOff=true;h.emit('status-blocked',payload);h.account.isOff=false;
  h.settings.readOnlyInspection=true;h.emit('status-blocked',payload);h.settings.readOnlyInspection=false;
  h.emit('status-blocked',payload,{sender:h.webContents,senderFrame:{url:'https://web.whatsapp.com/'}});
  h.webContents.mainFrame.url='https://private.invalid/';h.emit('status-blocked',payload);h.webContents.mainFrame.url='https://web.whatsapp.com/';
  h.account.platform='telegram-k';h.emit('status-blocked',payload);h.account.platform='whatsapp';
  assert.equal(h.host.length,before+1);assert.doesNotMatch(JSON.stringify(h.host),/private-key|private body/);
  h.emit('status-attempt',{pageToken:payload.pageToken,configRevision:payload.configRevision});assert.equal(h.host.at(-1).stage,'status-attempt');
  const count=h.host.length;h.emit('status-attempt',payload);assert.equal(h.host.length,count,'新的尝试不接受附带正文或错误码');
});

test('上下文回执必须明确采集范围、方向和上限，旧对象结果不可用于请求',async t=>{
  const h=harness(t);
  const get=()=>h.bridge.contextCommand(h.account.id,'get-context','','conversation-a');
  const context=get(),command=h.commands('get-context').at(-1);
  h.emit('command-result',{commandId:command.commandId,ok:true,messages:[{sender:'other',text:'public fixture'}],scope:'incoming-only',scopeReason:'Only explicit incoming markers'});
  assert.deepEqual(await context,{ok:true,messages:[{sender:'other',text:'public fixture'}],scope:'incoming-only',scopeReason:'Only explicit incoming markers'});
  const long=get();h.emit('command-result',{commandId:h.commands('get-context').at(-1).commandId,ok:true,messages:[{sender:'other',text:'public '.repeat(500)}],scope:'both-sides'});assert.equal((await long).messages[0].text.length,3500);
  for(const payload of [
    {messages:[],scope:'guessed'},
    {messages:[{sender:'unknown',text:'x'}],scope:'both-sides'},
    {messages:[{sender:'self',text:'x'}],scope:'incoming-only'},
    {messages:[{sender:'other',text:'x'.repeat(30001)}],scope:'both-sides'},
    {messages:Array.from({length:11},()=>({sender:'other',text:'x'})),scope:'both-sides'}
  ]) {
    const invalid=get(),rejected=assert.rejects(invalid,error=>error.code==='SMART_REPLY_CONTEXT_INVALID');
    h.emit('command-result',{commandId:h.commands('get-context').at(-1).commandId,ok:true,...payload});await rejected;
  }
  const stale=get(),rejected=assert.rejects(stale,/变化|失效/);
  h.emit('context',{conversationId:'peer-b',conversationKey:'conversation-b',conversationType:'private'});
  await rejected;assert.equal(h.calls.length,0);assert.equal(h.commands('send').length,0);
});
test('无稳定会话也可取白名单诊断，主frame和页面token不匹配不得接受',async t=>{
  const h=harness(t);h.record.context=null;h.record.pageToken='fixture-page-token';
  const diagnostics={adapter:'unsupported',supported:false,canRead:false,canCompose:false,conversationType:'unknown',hasStableConversation:false,translatedCount:0,pendingCount:0,events:[{at:42,kind:'ready'}]};
  const operation=h.bridge.contextCommand(h.account.id,'get-diagnostics'),command=h.commands('get-diagnostics').at(-1);
  assert.equal(command.pageToken,h.record.pageToken);
  h.emit('command-result',{commandId:command.commandId,ok:true,pageToken:h.record.pageToken,diagnostics},{sender:h.webContents,senderFrame:{}});assert.equal(h.bridge.commands.size,1);
  h.emit('command-result',{commandId:command.commandId,ok:true,pageToken:h.record.pageToken,diagnostics:{...diagnostics,html:'private-chat',apiKey:'private-key'}});
  assert.deepEqual((await operation).diagnostics,diagnostics);
  const invalid=h.bridge.contextCommand(h.account.id,'get-diagnostics'),rejected=assert.rejects(invalid,/页面|标识/);
  h.emit('command-result',{commandId:h.commands('get-diagnostics').at(-1).commandId,ok:true,pageToken:'old-page-token',diagnostics});await rejected;
  assert.equal(h.calls.length,0);assert.equal(h.commands('send').length,0);
});

for(const action of ['show-translations','hide-translations','get-diagnostics'])test(`页面维护 ${action} 跨聊天变化完成，仍拒绝旧页面回执`,async t=>{
  const h=harness(t);h.emit('ready',{pageToken:'public-page-maintenance'});
  const diagnostics={adapter:'unsupported',supported:false,canRead:false,canCompose:false,conversationType:'unknown',hasStableConversation:false,translatedCount:0,pendingCount:0,events:[]};
  const work=h.bridge.contextCommand(h.account.id,action),command=h.commands(action).at(-1);
  h.emit('context',{conversationId:'peer-b',conversationKey:'conversation-b',conversationType:'private'});
  h.emit('command-result',{commandId:command.commandId,ok:true,pageToken:command.pageToken,diagnostics});assert.equal((await work).ok,true);
  const stale=h.bridge.contextCommand(h.account.id,action),rejected=assert.rejects(stale,/页面/);
  h.emit('command-result',{commandId:h.commands(action).at(-1).commandId,ok:true,pageToken:'replaced-page',diagnostics});await rejected;
  assert.equal(h.commands('send').length,0);assert.equal(h.nativeWrites.length,0);
});

test('页面维护超时和上下文读取超时不借用草稿错误文案',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});const h=harness(t);h.emit('ready',{pageToken:'public-page-maintenance'});
  for(const action of ['show-translations','hide-translations','get-diagnostics','get-context']){
    const rejected=assert.rejects(h.bridge.contextCommand(h.account.id,action),error=>/超时/.test(error.message)&&!error.message.includes('草稿'));
    t.mock.timers.tick(8000);await rejected;
  }
});

test('页面维护显隐失败不翻转状态，连续操作串行且只提交已确认结果',async t=>{
  const h=harness(t);h.emit('ready',{pageToken:'public-page-maintenance'});
  const failed=h.bridge.togglePageTranslations(h.account.id),rejected=assert.rejects(failed,/public failure/);await new Promise(setImmediate);
  let command=h.commands('hide-translations').at(-1);assert.ok(command);h.emit('command-result',{commandId:command.commandId,pageToken:command.pageToken,ok:false,error:'public failure'});await rejected;assert.equal(h.record.hideTranslations,false);
  const first=h.bridge.togglePageTranslations(h.account.id),second=h.bridge.togglePageTranslations(h.account.id);await new Promise(setImmediate);
  command=h.commands().at(-1);assert.equal(command.action,'hide-translations');assert.equal(h.commands('show-translations').length,0);
  h.emit('command-result',{commandId:command.commandId,ok:true,pageToken:command.pageToken});await first;await new Promise(setImmediate);
  assert.equal(h.record.hideTranslations,true);command=h.commands().at(-1);assert.equal(command.action,'show-translations');
  h.emit('command-result',{commandId:command.commandId,ok:true,pageToken:command.pageToken});await second;assert.equal(h.record.hideTranslations,false);
});

test('页面维护排队显隐不能进入替换后的网页，新文档恢复默认显示',async t=>{
  const h=harness(t);h.emit('ready',{pageToken:'public-page-maintenance'});h.record.hideTranslations=true;
  const work=h.bridge.togglePageTranslations(h.account.id),queued=h.bridge.togglePageTranslations(h.account.id);
  const rejected=Promise.all([assert.rejects(work,/变化|跳转/),assert.rejects(queued,/变化|跳转/)]);await new Promise(setImmediate);
  const count=h.commands().length;h.bridge.beginNavigation(h.record);h.emit('ready',{pageToken:'public-new-page-maintenance'});await rejected;
  assert.equal(h.record.hideTranslations,false);assert.equal(h.commands().length,count);
});
test('顶层导航开始立即废弃旧页诊断回执，新ready前不得写成complete',async t=>{
  const h=harness(t);h.record.pageToken='old-page-token';
  const old=h.bridge.contextCommand(h.account.id,'get-diagnostics'),command=h.commands('get-diagnostics').at(-1),rejected=assert.rejects(old,/跳转|失效/);
  h.bridge.beginNavigation(h.record);await rejected;assert.equal(h.record.pageToken,'');assert.equal(h.bridge.commands.size,0);assert.equal(h.record.context,null);
  h.emit('command-result',{commandId:command.commandId,ok:true,pageToken:'old-page-token',diagnostics:{}});assert.equal(h.bridge.commands.size,0);
  h.emit('ready',{pageToken:'new-page-token'});assert.equal(h.record.pageToken,'new-page-token');assert.equal(h.calls.length,0);
});
test('明确关闭发送确认后仍等待guest回执，失败不显示自动发送成功',async t=>{
  const h=harness(t,async()=>({text:'Reviewed text'}));h.bridge.getSettings=()=>({confirmSend:false});
  const first=h.prepare();await new Promise(setImmediate);
  const command=h.commands('send').at(-1);assert.ok(command);h.ack(command);await first;
  assert.deepEqual(h.host.map(e=>e.stage),['translating','sent']);assert.ok(h.host.every(e=>e.automatic));
  const second=h.prepare();await new Promise(setImmediate);h.ack(h.commands('send').at(-1),false,'网页拒绝');await second;
  assert.equal(h.host.filter(e=>e.stage==='sent').length,1);assert.equal(h.bridge.pending.size,0);assert.equal(h.host.at(-2).stage,'error');
});

test('仅登记的 guest 主 frame 可翻译或上报，配置不包含服务密钥或代理凭据', async t => {
  const h = harness(t);
  const unknown = { isDestroyed: () => false, mainFrame: {} };
  for (const event of [
    { sender: unknown, senderFrame: unknown.mainFrame },
    { sender: h.webContents, senderFrame: { url: h.webContents.mainFrame.url } }
  ]) {
    await assert.rejects(h.invoke(incoming('hello'), event), /无权/);
    for (const name of ['ready', 'status', 'prepare-send', 'draft-invalidated', 'command-result']) h.emit(name, { text: 'hello', draftId: 'draft-a' }, event);
  }
  assert.equal(h.calls.length, 0);
  assert.equal(h.bridge.pending.size, 0);
  assert.equal(h.reports.length, 0);
  assert.equal(h.guest.length, 0);
  h.emit('ready');
  const config = h.guest.at(-1);
  assert.equal(config.channel, 'free:chat:config');
  assert.equal(config.payload.platform, 'demo');
  assert.equal(config.payload.serviceReady, true);
  assert.deepEqual(config.payload.translation, h.account.translation);
  assert.doesNotMatch(JSON.stringify(config), /private-|password|apiKey|proxy/);
  h.webContents.destroyed = true;
  await assert.rejects(h.invoke(incoming('hello')), /无权/);
});

test('接收翻译合并同一请求、缓存成功结果，拒绝发送方向和无效输入', async t => {
  const operation = deferred(), h = harness(t, () => operation.promise);
  const first = h.invoke(incoming('hello')), second = h.invoke(incoming('hello'));
  await Promise.resolve();
  assert.equal(h.calls.length, 1);
  operation.resolve({ text: '你好' });
  assert.deepEqual(await first, { text: '你好' });
  assert.deepEqual(await second, { text: '你好' });
  assert.deepEqual(await h.invoke(incoming('hello')), { text: '你好' });
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.calls[0], { text: 'hello', from: 'auto', to: 'zh' });
  for (const payload of [{ direction: 'outgoing', text: 'hello' }, incoming(' '), incoming('x'.repeat(12001)), incoming(null)]) {
    await assert.rejects(h.invoke(payload));
  }
  h.account.translation.incoming = false;
  assert.deepEqual(await h.invoke(incoming('hello')),{code:-777,manual:'received',text:''});
  h.account.translation.incoming = true;
  h.service.provider = 'none';
  await assert.rejects(h.invoke(incoming('hello')), /配置/);
  assert.equal(h.calls.length, 1);
});

test('接收翻译按有界队列等待，失败释放槽，不把正常历史负载判成请求过快', async t => {
  const operations = [], h = harness(t, () => { const operation = deferred(); operations.push(operation); return operation.promise; });
  const first = h.invoke(incoming('a')), second = h.invoke(incoming('b')), third = h.invoke(incoming('c'));
  await Promise.resolve();
  assert.equal(h.calls.length,2);
  assert.equal(h.bridge.translationQueue.waiting.length,1);
  const fourth=h.invoke(incoming('d'));await Promise.resolve();assert.equal(h.calls.length,2);
  const failed = assert.rejects(first, /服务不可用/);
  operations[0].reject(new Error('服务不可用'));
  operations[1].resolve({ text: 'B' });await Promise.all([failed,second]);
  assert.equal(h.calls.length,4);operations[2].resolve({text:'C'});operations[3].resolve({text:'D'});await Promise.all([third,fourth]);
  assert.equal(h.record.chatInFlight, 0);
  const retry = h.invoke(incoming('a'));
  await Promise.resolve();
  assert.equal(h.calls.length, 5);
  operations[4].resolve({ text: 'A' }); await retry;
  h.record.chatTimes = Array(120).fill(Date.now());
  const next=h.invoke(incoming('new'));await Promise.resolve();assert.equal(h.calls.length,6);operations[5].resolve({text:'New'});await next;
});

test('账号语言或服务变化后丢弃在途译文，并以新配置重译', async t => {
  for (const change of ['language', 'service']) await t.test(change, async t => {
    const operations = [], h = harness(t, () => { const operation = deferred(); operations.push(operation); return operation.promise; });
    const stale = h.invoke(incoming('hello'));
    const rejected = assert.rejects(stale, /变化|丢弃/);
    await Promise.resolve();
    if (change === 'language') h.account.translation.to = 'fr';
    else Object.assign(h.service, { provider: 'libretranslate', endpoint: 'https://translate.example.test/' });
    h.bridge.update(h.account.id);
    const fresh = h.invoke(incoming('hello'));
    await Promise.resolve();
    assert.equal(h.calls.length, 2);
    operations[0].resolve({ text: '过期译文' }); operations[1].resolve({ text: '新译文' });
    await rejected;
    assert.deepEqual(await fresh, { text: '新译文' });
    assert.deepEqual(await h.invoke(incoming('hello')), { text: '新译文' });
    assert.equal(h.calls.length, 2);
  });
});

test('A聊天两个慢请求切B后立即释放旧槽，B两条可启动且旧结果不入缓存',async t=>{
  const operations=[],signals=[],h=harness(t,input=>{const op=deferred();operations.push(op);signals.push(input.signal);return op.promise;});
  const a=h.invoke(incoming('A1')),b=h.invoke(incoming('A2'));await Promise.resolve();const old=Promise.all([assert.rejects(a,/变化/),assert.rejects(b,/变化/)]);
  h.emit('context',{conversationId:'peer-b',conversationKey:'conversation-b',conversationType:'private'});assert.equal(h.record.chatInFlight,0);assert.ok(signals.every(s=>s.aborted));
  const payload=text=>({...incoming(text),conversationId:'peer-b',conversationKey:'conversation-b'}),fresh=[h.invoke(payload('B1')),h.invoke(payload('B2'))];await Promise.resolve();assert.equal(operations.length,4);assert.equal(h.record.chatInFlight,2);
  operations[0].resolve({text:'Old1'});operations[1].resolve({text:'Old2'});await old;assert.equal(h.record.chatInFlight,2);assert.equal(h.bridge.cache.size,0);
  operations[2].resolve({text:'New1'});operations[3].resolve({text:'New2'});await Promise.all(fresh);assert.equal(h.record.chatInFlight,0);assert.equal(h.bridge.cache.size,2);
});
test('只切账号到后台保留接收队列，关闭/导航/退出则Abort并拒绝晚到译文',async t=>{
  for(const action of ['background','drop','navigation','close'])await t.test(action,async t=>{
    const operation=deferred();let signal;const h=harness(t,input=>{signal=input.signal;return operation.promise;});const pending=h.invoke(incoming('Public delayed body'));await Promise.resolve();
    if(action==='background'){h.select('other-account');h.bridge.invalidate(h.account.id,'切账号');assert.equal(signal.aborted,false);operation.resolve({text:'Background allowed'});assert.deepEqual(await pending,{text:'Background allowed'});}
    else{const rejected=assert.rejects(pending,/取消|关闭|跳转|退出/);if(action==='drop')h.bridge.drop(h.account.id);else if(action==='navigation')h.bridge.beginNavigation(h.record);else h.bridge.close();assert.equal(signal.aborted,true);assert.equal(h.record.chatInFlight,0);await rejected;operation.resolve({text:'Must discard'});await Promise.resolve();assert.equal(h.bridge.cache.size,0);assert.equal(h.commands('send').length,0);}
  });
});
test('草稿翻译中取消会中止HTTP并释放发送槽，晚到结果不建立确认或发送',async t=>{
  const operation=deferred();let signal;const h=harness(t,input=>{signal=input.signal;return operation.promise;});const pending=h.prepare({text:'公开含汉字草稿'});await Promise.resolve();const request=[...h.bridge.pending.values()][0];const cancelled=h.bridge.cancel(request,'用户已取消');assert.equal(signal.aborted,true);assert.equal(h.bridge.translationQueue.active(h.record,'outgoing'),0);await pending;await cancelled;operation.resolve({text:'Must discard'});await Promise.resolve();assert.equal(h.bridge.pending.size,0);assert.equal(h.host.some(e=>e.stage==='ready'),false);assert.equal(h.commands('send').length,0);
});

test('新页面相同文本不共用旧页面尚未完成的翻译', async t => {
  const operations = [], h = harness(t, () => { const operation = deferred(); operations.push(operation); return operation.promise; });
  const stale = h.invoke(incoming('hello'));
  const rejected = assert.rejects(stale, /变化|丢弃/);
  await Promise.resolve();
  h.emit('ready');
  const fresh = h.invoke(incoming('hello')).then(value => ({ value }), error => ({ error }));
  await Promise.resolve();
  const count = h.calls.length;
  for (const operation of operations) operation.resolve({ text: '当前页译文' });
  await rejected;
  const result = await fresh;
  assert.equal(count, 2, '新页面必须启动自己的翻译');
  assert.equal(result.error, undefined);
  assert.deepEqual(result.value, { text: '当前页译文' });
});

function whatsappHarness(t,platform='whatsapp',translator,options) {
  const h=harness(t,translator,options);h.account.platform=platform;h.account.translation.from='en';
  const midnight=new Date();midnight.setHours(0,0,0,0);h.emit('ready',{pageToken:'wa-unit-page-token',historyBoundary:midnight.getTime()});
  h.message=(text,overrides={})=>({...incoming(text),pageToken:'wa-unit-page-token',timestamp:(midnight.getTime()+60000)/1000,star:false,...overrides});
  h.midnight=midnight.getTime();return h;
}

const nativeIncoming=(h,text,remote='15550000000@lid',overrides={})=>h.message(text,{sourceKind:'native-message',sourceConversationId:remote,sourceConversationKey:h.account.platform+':'+remote,sourceConversationType:remote.endsWith('@g.us')?'group':remote.endsWith('@newsletter')?'channel':'private',...overrides});

test('WA逐条原生来信按消息peer配置，不依赖选中会话，主框架和page token仍严格绑定',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])await t.test(platform,async t=>{
    const h=whatsappHarness(t,platform);h.webContents.mainFrame.url='https://web.whatsapp.com/';h.record.context=null;
    const subjects=[];h.bridge.getTranslation=(_id,peer)=>{subjects.push(peer);return peer==='15550000000@lid'?{...h.account.translation,from:'fr',to:'es'}:h.account.translation;};
    const value=await h.invoke(nativeIncoming(h,'Public first peer message'));assert.equal(value.text,'译文：Public first peer message');assert.ok(subjects.every(peer=>peer==='15550000000@lid'));assert.equal(h.calls.length,1);
    assert.deepEqual(h.calls[0],{text:'Public first peer message',from:'fr',to:'es'},'the message peer override must drive the actual service request');
    const payload=nativeIncoming(h,'Public denied source');
    for(const invalid of [{...payload,sourceKind:'unknown'},{...payload,sourceConversationId:undefined},{...payload,sourceConversationKey:'wrong'},{...payload,sourceConversationType:'group'},{...payload,sourceConversationId:'a nickname'},{...payload,sourceKind:undefined}])await assert.rejects(h.invoke(invalid),/来源未确认/);
    await assert.rejects(h.invoke({...payload,pageToken:'old-public-token'}),/页面已变化/);
    await assert.rejects(h.invoke(payload,{...h.event,senderFrame:{url:'https://web.whatsapp.com/'}}),/无权/);
    h.webContents.mainFrame.url='https://foreign.invalid/';await assert.rejects(h.invoke(payload),/来源页面未确认/);assert.equal(h.calls.length,1);
  });
});

test('WA逐条原生消息跨selected/header元数据变更沿用一次来信请求，真实配置改动仍取消',async t=>{
  const operation=deferred();let signal;
  const h=whatsappHarness(t,'whatsapp',input=>{signal=input.signal;return operation.promise;});h.webContents.mainFrame.url='https://web.whatsapp.com/';
  const payload=nativeIncoming(h,'Public independent incoming'),first=h.invoke(payload);await Promise.resolve();await Promise.resolve();assert.equal(h.calls.length,1);
  h.emit('context',{conversationId:'15550000001@lid',conversationKey:'whatsapp:15550000001@lid',conversationType:'private'});assert.equal(signal.aborted,false);assert.equal(h.guest.filter(value=>value.channel==='free:chat:config').at(-1).payload.contextOnly,true);
  const second=h.invoke(payload);await Promise.resolve();assert.equal(h.calls.length,1);operation.resolve({text:'Public stable result'});assert.equal((await first).text,'Public stable result');assert.equal((await second).text,'Public stable result');
  const pending=deferred();let cancelled;
  const other=whatsappHarness(t,'whatsapp',input=>{cancelled=input.signal;return pending.promise;});other.webContents.mainFrame.url='https://web.whatsapp.com/';
  const stale=other.invoke(nativeIncoming(other,'Public old policy')),rejected=assert.rejects(stale,/配置|变化|取消/);await Promise.resolve();await Promise.resolve();other.account.translation.to='fr';other.bridge.update(other.account.id);assert.equal(cancelled.aborted,true);await rejected;
  assert.equal(other.guest.filter(value=>value.channel==='free:chat:config').at(-1).payload.contextOnly,false);
});

test('WA逐条原生来源保留群频道、旧消息、未知年龄、接收和己方开关语义',async t=>{
  const h=whatsappHarness(t);h.webContents.mainFrame.url='https://web.whatsapp.com/';h.record.context=null;
  for(const peer of ['123-456@g.us','77777@newsletter'])assert.deepEqual(await h.invoke(nativeIncoming(h,'Public gated group '+peer,peer)),{code:-777,manual:'received',text:''});assert.equal(h.calls.length,0);
  assert.equal((await h.invoke(nativeIncoming(h,'Public old history',undefined,{timestamp:h.midnight/1000-1}))).manual,'old');
  assert.equal((await h.invoke(nativeIncoming(h,'Public unknown age',undefined,{timestamp:null}))).unknownAge,true);assert.equal(h.calls.length,0);
  h.account.translation.incoming=false;assert.equal((await h.invoke(nativeIncoming(h,'Public receive disabled'))).manual,'received');assert.equal(h.calls.length,0);
  h.account.translation.incoming=true;h.account.translation.outgoing=false;assert.equal((await h.invoke(nativeIncoming(h,'Public own disabled',undefined,{direction:'self'}))).manual,'manual');assert.equal(h.calls.length,0);
  h.account.translation.group=true;assert.equal((await h.invoke(nativeIncoming(h,'Public allowed group','123-456@g.us'))).text,'译文：Public allowed group');assert.equal(h.calls.length,1);
});
test('群策略停用沿received隐藏且早于缓存历史retry，私聊source不被当前群上下文阻断',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])await t.test(platform,async t=>{
    const h=whatsappHarness(t,platform,async()=>{throw new Error('HTTP 429 public service failure');});h.webContents.mainFrame.url='https://web.whatsapp.com/';
    h.record.context={conversationId:'123-456@g.us',conversationKey:platform+':123-456@g.us',conversationType:'group'};
    h.bridge.translateOverride=()=>{throw new Error('A policy-disabled explicit override must not call a service');};
    await h.bridge.cacheFor(h.record).setAsync('en','zh','Public policy cached','Public retained cached translation');
    for(const peer of ['123-456@g.us','77777@newsletter'])for(const history of [false,true])for(const retry of [false,true])for(const direction of ['incoming','self']){
      h.settings.historyTranslation=history;
      const payload=nativeIncoming(h,'Public policy cached',peer,{direction,retry,timestamp:h.midnight/1000-1,...(retry?{actionSwitchType:'google'}:{})});
      assert.deepEqual(await h.invoke(payload),{code:-777,manual:'received',text:''});
    }
    assert.equal(h.calls.length,0);assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Public policy cached'),'Public retained cached translation');
    await assert.rejects(h.invoke(nativeIncoming(h,'Public private source still reaches service')),/HTTP 429/);assert.equal(h.calls.length,1);
    h.account.translation.group=true;
    await assert.rejects(h.invoke(nativeIncoming(h,'Public group real failure','123-456@g.us')),/HTTP 429/);assert.equal(h.calls.length,2);
    h.account.translation.incoming=false;
    assert.deepEqual(await h.invoke(nativeIncoming(h,'Public account disabled group','123-456@g.us',{retry:true})),{code:-777,manual:'received',text:''});assert.equal(h.calls.length,2);
  });
});
test('已证PN/LID展示来源在header双向变化时沿用现存对象配置，实际请求语言稳定',async t=>{
  const source=require('node:fs').readFileSync(require.resolve('../src/chat-preload.cjs'),'utf8'),begin=source.indexOf('function whatsappMessageSourceId('),end=source.indexOf('\nfunction detectContext(',begin),selector=source.slice(begin,end),vm=require('node:vm');
  assert.ok(begin>0&&end>begin);const pn='15550000000@c.us',lid='90001@lid';
  for(const kind of ['PN only','LID only','both'])await t.test(kind,async t=>{
    const h=whatsappHarness(t);h.webContents.mainFrame.url='https://web.whatsapp.com/';h.record.context=null;
    h.account.chatSettings=Object.fromEntries((kind==='PN only'?[pn]:kind==='LID only'?[lid]:[pn,lid]).map(id=>[id,{kind:'unknown',translation:{from:id===pn?'fr':'de',to:id===pn?'es':'vi'}}]));
    h.bridge.getTranslation=(_id,peer)=>({...h.account.translation,...h.account.chatSettings[peer]?.translation});
    const conversationTypes=Object.fromEntries(Object.entries(h.account.chatSettings).map(([id,value])=>[id,value.kind])),expected=kind==='LID only'?lid:pn;
    for(const header of [pn,lid,pn]){
      const metadata={remoteId:header,aliases:header===pn?[pn,lid]:[lid,pn]},peer=vm.runInNewContext(selector+'\nwhatsappMessageSourceId(metadata)',{metadata,config:{conversationTypes}}),text='Public '+kind+' header '+header+' index '+h.calls.length;
      assert.equal(peer,expected);await h.invoke(nativeIncoming(h,text,peer));
      assert.deepEqual(h.calls.at(-1),{text,from:expected===pn?'fr':'de',to:expected===pn?'es':'vi'});
    }
    assert.equal(Object.keys(h.account.chatSettings).length,kind==='both'?2:1,'native alias routing does not migrate or merge stored settings');
  });
});

test('两种 WhatsApp 的己方也进入气泡展示，语言方向是发送目标到我的语言',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])await t.test(platform,async t=>{
    const h=whatsappHarness(t,platform);await h.invoke(h.message('Self bubble',{direction:'self'}));
    assert.deepEqual(h.calls,[{text:'Self bubble',from:'en',to:'zh'}]);
    await h.invoke(h.message('Incoming bubble'));assert.deepEqual(h.calls[1],{text:'Incoming bubble',from:'en',to:'zh'});
    h.account.translation.outgoingTo='fr';await h.invoke(h.message('Autre texte',{direction:'self'}));assert.equal(h.calls[2].from,'fr');
  });
});

test('有效接收关闭先返回禁用状态：自动或旧手译retry均不读缓存/发API，账号默认开启不能越过对象关闭',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])await t.test(platform,async t=>{
    const wa=platform.startsWith('whatsapp'),h=wa?whatsappHarness(t,platform):harness(t);h.account.platform=platform;if(!wa)h.emit('ready',{pageToken:'public-policy-page'});
    h.bridge.cacheFor(h.record).set('en','zh','Have you eaten?','公开缓存译文');
    h.bridge.getTranslation=()=>({...h.account.translation,incoming:false});
    const original=h.bridge.cacheFor;let reads=0;h.bridge.cacheFor=()=>{reads++;throw new Error('关闭状态不应解析缓存命名空间');};
    try{
      for(const direction of wa?['incoming','self']:['incoming']){
        const payload=wa?h.message('Have you eaten?',{direction}):{...incoming('Have you eaten?'),pageToken:h.record.pageToken};
        for(const options of [{},{retry:true},{retry:true,actionSwitchType:'google'},{retry:true,actionSwitchType:'gpt'}])assert.deepEqual(await h.invoke({...payload,...options}),{code:-777,manual:'received',text:''});
      }
      h.service.provider='none';assert.deepEqual(await h.invoke(wa?h.message('Uncached public body'):{...incoming('Uncached public body'),pageToken:h.record.pageToken}),{code:-777,manual:'received',text:''});
      assert.equal(reads,0);assert.equal(h.calls.length,0);
    }finally{h.bridge.cacheFor=original;}
    assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Have you eaten?'),'公开缓存译文');
  });
});

test('关闭不清持久缓存，重新开启后相同消息零额外API复用；己方也服从有效接收开关',async t=>{
  const fs=require('node:fs'),h=diskCacheHarness(t),payload=h.message('Have you eaten?');
  assert.equal((await h.invoke(payload)).text,'译文：Have you eaten?');assert.equal(h.calls.length,1);
  await h.bridge.flushCaches();
  const before=fs.readFileSync(h.cacheFile,'utf8');h.account.translation.incoming=false;
  for(const direction of ['incoming','self'])assert.deepEqual(await h.invoke({...payload,direction}),{code:-777,manual:'received',text:''});
  assert.equal(fs.readFileSync(h.cacheFile,'utf8'),before);assert.equal(h.bridge.cacheFor(h.record).get('en','zh',payload.text),'译文：Have you eaten?');assert.equal(h.calls.length,1);
  h.account.translation.incoming=true;
  for(const direction of ['incoming','self'])assert.equal((await h.invoke({...payload,direction})).text,'译文：Have you eaten?');
  assert.equal(h.calls.length,1);assert.equal(fs.readFileSync(h.cacheFile,'utf8'),before);
});

test('有效接收关闭拒绝旧手译retry但保留页面/来源/选择校验；开启后历史手动仍可显式翻译',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])await t.test(platform,async t=>{
    const wa=platform.startsWith('whatsapp'),h=wa?whatsappHarness(t,platform):harness(t);h.account.platform=platform;h.account.translation.incoming=false;h.settings.historyTranslation=false;if(!wa)h.emit('ready',{pageToken:'public-policy-page'});
    const payload=wa?h.message('Explicit public translation',{timestamp:1,isOld:true}):{...incoming('Explicit public translation'),pageToken:h.record.pageToken,timestamp:1,isOld:true};
    assert.deepEqual(await h.invoke({...payload,retry:true}),{code:-777,manual:'received',text:''});assert.equal(h.calls.length,0);
    assert.deepEqual(await h.invoke(payload),{code:-777,manual:'received',text:''});assert.equal(h.calls.length,0);
    h.select(null);await assert.rejects(h.invoke({...payload,retry:true}),/切换/);assert.equal(h.calls.length,0);h.select(h.account.id);
    await assert.rejects(h.invoke({...payload,pageToken:'old-public-page',retry:true}),/页面/);assert.equal(h.calls.length,0);
    h.account.translation.incoming=true;assert.equal((await h.invoke(payload)).manual,'old');assert.equal(h.calls.length,0);
    assert.deepEqual(await h.invoke({...payload,retry:true}),{text:'译文：Explicit public translation'});assert.equal(h.calls.length,1);
  });
});

test('关闭有效接收后丢弃迟到API，已显示结果的缓存保存不复显译文或清已有缓存',async t=>{
  for(const stage of ['api','cache'])await t.test(stage,async t=>{
    const operation=deferred(),h=stage==='cache'?diskCacheHarness(t):whatsappHarness(t,'whatsapp',()=>operation.promise);
    h.bridge.cacheFor(h.record).set('en','zh','Earlier public cache','保留旧缓存');
    const hold=stage==='cache'?holdCacheWrite(h):null,pending=h.invoke(h.message('Late after disabled'));
    let saving,rejected;if(hold){assert.equal((await pending).text,'译文：Late after disabled');saving=h.bridge.flushCaches();await hold.entered;}else{rejected=assert.rejects(pending,/变化|丢弃/);await new Promise(setImmediate);}
    h.account.translation.incoming=false;
    if(hold)hold.release();else operation.resolve({text:'不得展示迟到译文'});
    if(hold)await saving;else await rejected;
    if(stage==='api')assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Late after disabled'),undefined);
    // Persistence of a result accepted before disabling does not re-run display.
    assert.deepEqual(await h.invoke(h.message('Late after disabled')),{code:-777,manual:'received',text:''});
    assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Earlier public cache'),'保留旧缓存');assert.equal(h.commands('send').length,0);
  });
});

test('关闭发送翻译时原手动/自动设置生效，接收关闭先返回关闭状态',async t=>{
  const h=whatsappHarness(t);h.account.translation.outgoing=false;
  assert.deepEqual(await h.invoke(h.message('Manual self',{direction:'self'})),{code:-999,manual:'manual',text:''});assert.equal(h.calls.length,0);
  h.settings.pauseTransFromSelf=false;await h.invoke(h.message('Automatic self',{direction:'self'}));assert.equal(h.calls.length,1);
  h.account.translation.incoming=false;
  for(const direction of ['self','incoming'])assert.deepEqual(await h.invoke(h.message('Receive paused '+direction,{direction})),{code:-777,manual:'received',text:''});
  h.settings.pauseTransFromSelf=true;assert.equal((await h.invoke(h.message('Pause before receive',{direction:'self'}))).manual,'received');assert.equal(h.calls.length,1);
});

test('己方星标不受关闭发送的暂停，接收关闭隐藏缓存且保留群与只读边界',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])await t.test(platform,async t=>{
  const h=whatsappHarness(t,platform);h.account.translation.outgoing=false;h.settings.pauseTransFromSelf=true;
  const starred=h.message('Starred self',{direction:'self',star:true,timestamp:h.midnight/1000-1});
  assert.deepEqual(await h.invoke(starred),{text:'译文：Starred self'});assert.deepEqual(h.calls,[{text:'Starred self',from:'en',to:'zh'}]);
  assert.deepEqual(await h.invoke({...starred,text:'Nonstar self',star:false}),{code:-999,manual:'manual',text:''});
  h.account.translation.incoming=false;
  assert.deepEqual(await h.invoke({...starred,text:'Receive off starred'}),{code:-777,manual:'received',text:''});
  assert.deepEqual(await h.invoke(starred),{code:-777,manual:'received',text:''});assert.equal(h.calls.length,1,'关闭后不展示已命中缓存');
  h.account.translation.incoming=true;assert.deepEqual(await h.invoke(starred),{text:'译文：Starred self'});assert.equal(h.calls.length,1,'重开复用缓存无需API');h.account.translation.incoming=false;
   h.record.context.conversationType='group';assert.deepEqual(await h.invoke(starred),{code:-777,manual:'received',text:''});
  h.record.context.conversationType='private';h.settings.readOnlyInspection=true;await assert.rejects(h.invoke(starred),/只读/);assert.equal(h.calls.length,1);
  });
});

test('历史界线是页面初始化本地零点：今日消息自动、昨日非星标手动、星标不算历史',async t=>{
  const h=whatsappHarness(t);
  await h.invoke(h.message('Today text'));assert.equal(h.calls.length,1);
  assert.deepEqual(await h.invoke(h.message('Yesterday text',{timestamp:h.midnight/1000-1})),{code:-888,manual:'old',text:''});
  await h.invoke(h.message('Yesterday starred',{timestamp:h.midnight/1000-1,star:true}));assert.equal(h.calls.length,2);
  h.settings.historyTranslation=true;await h.invoke(h.message('Yesterday text',{timestamp:h.midnight/1000-1}));assert.equal(h.calls.length,3);
  h.settings.historyTranslation=false;
  for(const overrides of [{timestamp:null},{star:null},{timestamp:'old'}])assert.equal((await h.invoke(h.message('Unknown metadata '+JSON.stringify(overrides),overrides))).unknownAge,true);
  assert.equal(h.calls.length,3);
  const previousBoundary=h.record.historyBoundary;h.emit('context',{conversationId:'peer-b',conversationKey:'conversation-b',conversationType:'private'});assert.equal(h.record.historyBoundary,previousBoundary,'切换会话不能重置零点界线');
});

test('接收开启时语言缓存仍优先于历史和发送暂停，接收关闭先隐藏，清除后重新执行限制',async t=>{
  const h=whatsappHarness(t);await h.invoke(h.message('Cached bubble'));
  h.account.translation.incoming=false;h.account.translation.outgoing=false;h.settings.pauseTransFromSelf=true;
  assert.deepEqual(await h.invoke(h.message('Cached bubble',{direction:'self',timestamp:h.midnight/1000-1})),{code:-777,manual:'received',text:''});assert.equal(h.calls.length,1);
  h.service.provider='none';assert.deepEqual(await h.invoke(h.message('Cached bubble')),{code:-777,manual:'received',text:''});
  h.account.translation.incoming=true;assert.deepEqual(await h.invoke(h.message('Cached bubble',{direction:'self',timestamp:h.midnight/1000-1})),{text:'译文：Cached bubble'});assert.deepEqual(await h.invoke(h.message('Cached bubble')),{text:'译文：Cached bubble'});assert.equal(h.calls.length,1);
  await h.bridge.clearCache();assert.equal((await h.invoke(h.message('Cached bubble',{direction:'self'}))).manual,'manual');
});

test('真实手动重试不能越过总关闭；开启时可绕过缓存/发送暂停/历史手动，服务仅固定Google/GPT',async t=>{
  const overrides=[],h=whatsappHarness(t);h.bridge.translateOverride=async(input,record,provider)=>{overrides.push({input,record:record.id,provider});return {text:'Override '+provider};};
  await h.invoke(h.message('Retry body'));h.account.translation.incoming=false;h.account.translation.outgoing=false;
  assert.deepEqual(await h.invoke(h.message('Retry body',{direction:'self',timestamp:h.midnight/1000-1,retry:true})),{code:-777,manual:'received',text:''});assert.equal(h.calls.length,1);
  h.account.translation.incoming=true;await h.invoke(h.message('Retry body',{direction:'self',timestamp:h.midnight/1000-1,retry:true}));assert.equal(h.calls.length,2,'开启后retry不读已有缓存，也不受发送暂停和历史手动限制');
  for(const [actionSwitchType,provider]of [['google','google'],['gpt','openai']])assert.deepEqual(await h.invoke(h.message('Retry body',{direction:'self',retry:true,actionSwitchType})),{text:'Override '+provider});
  assert.deepEqual(overrides.map(v=>v.provider),['google','openai']);assert.deepEqual(Object.keys(overrides[0].input).sort(),['from','text','to']);
  for(const invalid of [{retry:'true'},{retry:true,actionSwitchType:'https://untrusted.invalid/'},{actionSwitchType:'google'}])await assert.rejects(h.invoke(h.message('Invalid retry',invalid)));
  h.select(null);await assert.rejects(h.invoke(h.message('Retry body',{retry:true})),/切换/);assert.equal(h.calls.length,2);
});

test('手动重译不能绕过页面、群聊、未知类型或只读检查边界',async t=>{
  const h=whatsappHarness(t);
  await assert.rejects(h.invoke(h.message('Stale page',{pageToken:'old-page',retry:true})),/页面/);
  h.record.context.conversationType='group';assert.deepEqual(await h.invoke(h.message('Group text',{retry:true})),{code:-777,manual:'received',text:''});assert.throws(()=>h.bridge.contextPolicy(h.record,h.message('Group send text')),error=>error.code==='GROUP_TRANSLATION_DISABLED');
  h.record.context.conversationType='unknown';await assert.rejects(h.invoke(h.message('Unknown text',{retry:true})),/类型/);
  h.record.context.conversationType='private';h.settings.readOnlyInspection=true;
  for(const retry of [true,false])await assert.rejects(h.invoke(h.message('Readonly text',{retry})),/只读/);
  assert.equal(h.calls.length,0);assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Readonly text'),undefined);
});

test('发送译文先写反向缓存再等待确认；己方气泡读取原输入且不需要第二次API',async t=>{
  const h=whatsappHarness(t,'whatsapp',async()=>({text:'Approved English'}));const request=await h.prepare({text:'批准的中文'});
  assert.equal(request.stage,'ready');assert.equal(h.commands('send').length,0);
  assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Approved English'),'批准的中文');
  h.account.translation.incoming=false;h.account.translation.outgoing=false;
  assert.deepEqual(await h.invoke(h.message('Approved English',{direction:'self'})),{code:-777,manual:'received',text:''});assert.equal(h.calls.length,1);
  h.account.translation.incoming=true;assert.deepEqual(await h.invoke(h.message('Approved English',{direction:'self'})),{text:'批准的中文'});assert.equal(h.calls.length,1);
});

test('气泡重译失败或同步抛错都释放额度，不伪造缓存；只读切换后的在途结果被丢弃',async t=>{
  const h=whatsappHarness(t,'whatsapp',()=>{throw Error('Synchronous failure');});
  await assert.rejects(h.invoke(h.message('Failed body')),/Synchronous/);assert.equal(h.record.chatInFlight,0);assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Failed body'),undefined);
  const operation=deferred();h.bridge.translate=()=>operation.promise;const pending=h.invoke(h.message('Late readonly'));await Promise.resolve();h.settings.readOnlyInspection=true;operation.resolve({text:'Must discard'});await assert.rejects(pending,/丢弃/);assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Late readonly'),undefined);assert.equal(h.record.chatInFlight,0);
});

test('清缓存不让在途旧结果重新写入；新请求不与清除前的请求合并',async t=>{
  const operations=[],h=whatsappHarness(t,'whatsapp',()=>{const p=deferred();operations.push(p);return p.promise;});
  const old=h.invoke(h.message('Clear race')),rejected=assert.rejects(old,/缓存|丢弃/);await Promise.resolve();await h.bridge.clearCache();
  const current=h.invoke(h.message('Clear race'));await Promise.resolve();assert.equal(h.calls.length,2);
  operations[0].resolve({text:'Old result'});await rejected;assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Clear race'),undefined);
  operations[1].resolve({text:'Current result'});await current;assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Clear race'),'Current result');
});

test('手动 GPT 重译在宿主配置修订后失效，新配置不合并旧请求且不下发密钥',async t=>{
  const operations=[],h=whatsappHarness(t);h.bridge.translateOverride=()=>{const p=deferred();operations.push(p);return p.promise;};
  const payload=h.message('GPT configuration race',{retry:true,actionSwitchType:'gpt'});
  const stale=h.invoke(payload),rejected=assert.rejects(stale,/变化|丢弃/);await Promise.resolve();
  const before=h.record.chatConfigRevision;h.bridge.update();assert.equal(h.record.chatConfigRevision,before+1);
  const fresh=h.invoke(payload);await Promise.resolve();assert.equal(operations.length,2);
  operations[0].resolve({text:'Old GPT response'});await rejected;assert.equal(h.bridge.cacheFor(h.record).get('en','zh',payload.text),undefined);
  operations[1].resolve({text:'New GPT response'});assert.deepEqual(await fresh,{text:'New GPT response'});assert.equal(h.bridge.cacheFor(h.record).get('en','zh',payload.text),'New GPT response');
  const configs=h.guest.filter(item=>item.channel==='free:chat:config');assert.doesNotMatch(JSON.stringify(configs),/private-|apiKey|password|endpoint/);
});

test('宿主只读检查独立拒绝发送准备、确认、上下文和原生编辑命令',async t=>{
  const h=whatsappHarness(t);const request=await h.prepare();h.settings.readOnlyInspection=true;const count=h.guest.length,attempts=h.calls.length;
  await assert.rejects(h.bridge.prepare(h.record,{text:'Do not inspect',draftId:'readonly-draft'}),/只读/);
  for(const action of ['send','fill','original','cancel'])await assert.rejects(h.bridge.confirm({requestId:request.id,action}),/只读/);
  for(const action of ['get-context','fill-draft','clear-translations','show-translations'])await assert.rejects(h.bridge.contextCommand(h.account.id,action,'unit text','conversation-a'),/只读/);
  await assert.rejects(h.bridge.command(request,'send','unit text'),/只读/);
  await assert.rejects(h.insert({commandId:'no-edit',text:'No edit'}),/只读/);
  assert.equal(h.guest.length,count);assert.equal(h.calls.length,attempts);assert.deepEqual(h.nativeWrites,[]);assert.equal(h.bridge.pending.size,1);
});

test('发送需显式确认与 guest 成功回执，并发及重复确认只执行一次', async t => {
  const h = harness(t), request = await h.prepare();
  assert.deepEqual(h.calls[0], { text: request.original, from: 'zh', to: 'en' });
  assert.deepEqual(h.host.map(item => item.stage), ['translating', 'ready']);
  assert.equal(h.commands('send').length, 0);
  const completion = h.bridge.confirm({ requestId: request.id, action: 'send', text: '手工校对译文' });
  await assert.rejects(h.bridge.confirm({ requestId: request.id, action: 'send' }), /正在处理/);
  assert.equal(h.bridge.pending.size, 1, '回执前仍须保留待确认状态');
  assert.equal(h.commands('send').length, 1);
  const command = h.commands('send')[0];
  assert.equal(command.draftId, request.draftId);
  assert.equal(command.text, '手工校对译文');
  h.ack(command);
  assert.deepEqual(await completion, { ok: true });
  assert.equal(h.bridge.pending.size, 0);
  assert.equal(h.bridge.commands.size, 0);
  await assert.rejects(h.bridge.confirm({ requestId: request.id, action: 'send' }), /失效/);
  h.ack(command);
  assert.equal(h.commands('send').length, 1);
});

test('禁止发中文保护最终译文和主动选择的原文，拒绝后保留确认且可改成英文发送', async t => {
  const h = harness(t), request = await h.prepare();
  h.account.translation.prohibitChinese = true;
  for (const input of [{action:'send'}, {action:'send',text:'Mixed 漢𠮷 text'}, {action:'original'}]) {
    await assert.rejects(h.bridge.confirm({requestId:request.id,...input}), /含汉字.*阻止发送/);
    assert.equal(h.bridge.pending.get(request.id),request);
    assert.equal(request.busy,false);
    assert.equal(h.commands('send').length,0);
  }
  const confirmation=h.bridge.confirm({requestId:request.id,action:'send',text:'English only'});
  const command=h.commands('send')[0];assert.equal(command.text,'English only');h.ack(command);
  assert.deepEqual(await confirmation,{ok:true});
  assert.equal(h.bridge.pending.size,0);
});

test('只有本账号主 frame 的 command-result 可确认发送', async t => {
  const h = harness(t), request = await h.prepare();
  const completion = h.bridge.confirm({ requestId: request.id, action: 'fill' });
  const command = h.commands('fill')[0];
  const unknown = { mainFrame: {} };
  h.emit('command-result', { commandId: command.commandId, ok: true }, { sender: unknown, senderFrame: unknown.mainFrame });
  h.emit('command-result', { commandId: command.commandId, ok: true }, { sender: h.webContents, senderFrame: {} });
  assert.equal(h.bridge.commands.size, 1);
  assert.equal(h.bridge.pending.size, 1);
  h.ack(command);
  assert.deepEqual(await completion, { ok: true });
  assert.equal(h.commands('send').length, 0, '仅回填不能隐式发送');
});

test('翻译失败保留 pending，可显式发原文，guest 拒绝后仍可取消', async t => {
  const h = harness(t, async () => { throw new Error('翻译服务不可用'); });
  const request = await h.prepare();
  assert.equal(request.stage, 'error');
  assert.match(h.host.at(-1).error, /不可用/);
  assert.equal(h.bridge.pending.size, 1);
  assert.equal(h.commands('send').length, 0);
  await assert.rejects(h.bridge.confirm({ requestId: request.id, action: 'send' }), /尚未取得译文/);
  const completion = h.bridge.confirm({ requestId: request.id, action: 'original' });
  const rejected = assert.rejects(completion, /网页拒绝/), command = h.commands('send')[0];
  assert.equal(command.text, request.original);
  h.ack(command, false, '网页拒绝发送，原文已保留');
  await rejected;
  assert.equal(h.bridge.pending.size, 1);
  assert.equal(request.busy, false);
  assert.deepEqual(await h.bridge.confirm({ requestId: request.id, action: 'cancel' }), { ok: true });
  assert.equal(h.bridge.pending.size, 0);
  assert.equal(h.commands('cancel').length, 1);
  assert.equal(h.host.at(-1).stage, 'cancelled');
  assert.deepEqual(await h.bridge.confirm({ requestId: request.id, action: 'cancel' }), { ok: true });
});

test('翻译服务未配置时保留原文待处理，禁止自动发送', async t => {
  const h = harness(t); h.service.provider = 'none';
  const request = await h.prepare();
  assert.equal(request.stage, 'error');
  assert.equal(h.calls.length, 0);
  assert.equal(h.commands('send').length, 0);
  assert.equal(h.bridge.pending.size, 1);
  await h.bridge.confirm({ requestId: request.id, action: 'cancel' });
});

test('IPC 发送失败保留 pending，可取消而不会报告成功', async t => {
  const h = harness(t), request = await h.prepare(), originalSend = h.webContents.send;
  h.webContents.send = function(channel, payload) {
    if (channel === 'free:chat:command' && payload.action === 'send') throw new Error('网页进程不可用');
    originalSend.call(this, channel, payload);
  };
  await assert.rejects(h.bridge.confirm({ requestId: request.id, action: 'send' }), /进程不可用/);
  assert.equal(h.bridge.pending.size, 1);
  assert.equal(h.bridge.commands.size, 0);
  assert.equal(request.busy, false);
  await h.bridge.confirm({ requestId: request.id, action: 'cancel' });
  assert.equal(h.bridge.pending.size, 0);
});

test('guest IPC不可用时关闭宿主确认并明确不能证实取消成功', async t => {
  const h = harness(t), request = await h.prepare();
  h.webContents.send = () => { throw new Error('网页 IPC 已关闭'); };
  await assert.rejects(h.bridge.confirm({ requestId: request.id, action: 'send' }), /IPC 已关闭/);
  assert.equal(h.bridge.pending.size, 1);
  await assert.rejects(h.bridge.confirm({ requestId: request.id, action: 'cancel' }),/IPC 已关闭/);
  assert.equal(h.bridge.pending.size, 0);
  assert.equal(h.host.at(-1).stage, 'cancel-failed');
});

test('8 秒无回执返回失败并保留 pending，迟到成功回执不能假成功', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness(t), request = await h.prepare();
  const completion = h.bridge.confirm({ requestId: request.id, action: 'send' });
  const rejected = assert.rejects(completion, /没有确认|不要重复发送/), command = h.commands('send')[0];
  t.mock.timers.tick(7999);
  assert.equal(h.bridge.commands.size, 1);
  assert.equal(request.busy, true);
  t.mock.timers.tick(1);
  await rejected;
  assert.equal(h.bridge.commands.size, 0);
  assert.equal(h.bridge.pending.size, 1);
  assert.equal(request.busy, false);
  h.ack(command);
  assert.equal(h.bridge.pending.size, 1);
  assert.equal(h.commands('send').length, 1);
  await h.bridge.confirm({ requestId: request.id, action: 'cancel' });
});

test('页面、配置、账号或草稿变化使在途确认失效，迟到 ack 不得返回成功', async t => {
  for (const change of ['page', 'config', 'account', 'draft']) await t.test(change, async t => {
    const h = harness(t), request = await h.prepare();
    const completion = h.bridge.confirm({ requestId: request.id, action: 'send' });
    const rejected = assert.rejects(completion, /变化|失效|取消|切换|配置|关闭/), command = h.commands('send')[0];
    if (change === 'page') h.emit('ready');
    if (change === 'config') { h.account.translation.outgoingTo = 'fr'; h.bridge.update(h.account.id); }
    if (change === 'account') { h.select('account-b'); h.bridge.invalidate(h.account.id, '已切换账号'); }
    if (change === 'draft') h.emit('draft-invalidated', { draftId: request.draftId, reason: '草稿已变化' });
    assert.equal(h.bridge.pending.size, 0);
    h.ack(command);
    await rejected;
    assert.equal(h.commands('send').length, 1);
    assert.equal(h.host.at(-1).stage, 'cancelled');
  });
});

test('翻译未结束时草稿失效，后到译文不再打开确认', async t => {
  const operation = deferred(), h = harness(t, () => operation.promise);
  const preparation = h.bridge.prepare(h.record, { text: '待翻译草稿', draftId: 'draft-a',conversationId:'peer-a',conversationKey:'conversation-a' });
  const request = [...h.bridge.pending.values()][0];
  h.emit('draft-invalidated', { draftId: 'other-draft' });
  assert.equal(h.bridge.pending.size, 1);
  h.emit('draft-invalidated', { draftId: request.draftId, reason: '草稿修改' });
  operation.resolve({ text: '已过期' });
  await preparation;await h.bridge.cancelling.get(request.id);
  assert.equal(h.bridge.pending.size, 0);
  assert.deepEqual(h.host.map(item => item.stage), ['translating', 'cancelled']);
  assert.equal(h.commands('send').length, 0);
});

test('非当前账号、禁用发送翻译、无效草稿与过期确认不能发送', async t => {
  const h = harness(t);
  h.select('other-account');
  await assert.rejects(h.prepare(), /切换/);
  h.select(h.account.id); h.account.translation.outgoing = false;
  await assert.rejects(h.prepare(), /关闭/);
  h.account.translation.outgoing = true;
  for (const value of [{ text: ' ' }, { draftId: '' }, { draftId: 'x'.repeat(161) }, { conversationKey: 'x'.repeat(2001) }]) await assert.rejects(h.prepare(value));
  assert.equal(h.calls.length, 0);
  const request = await h.prepare();
  await assert.rejects(h.bridge.confirm({ requestId: request.id, action: 'unknown' }), /未知/);
  h.select('other-account');
  await assert.rejects(h.bridge.confirm({ requestId: request.id, action: 'send' }), /账号已改变/);
  h.select(h.account.id); request.created -= 5 * 60000 + 1;
  await assert.rejects(h.bridge.confirm({ requestId: request.id, action: 'send' }), /过期/);
  assert.equal(h.bridge.pending.size, 0);
  assert.equal(h.commands('send').length, 0);
});

test('关闭账号时拒绝等待中的命令并清理 pending', async t => {
  const h = harness(t), request = await h.prepare();
  const completion = h.bridge.confirm({ requestId: request.id, action: 'send' });
  const rejected = assert.rejects(completion, /关闭|取消/);
  h.bridge.drop(h.account.id);
  await rejected;
  assert.equal(h.bridge.pending.size, 0);
  assert.equal(h.bridge.commands.size, 0);
  assert.equal(h.host.at(-1).stage, 'cancel-failed');
});

test('取消等待guest回执，已触发提交时必须拒绝撤回成功',async t=>{
  const h=harness(t),request=await h.prepare();
  h.webContents.send=(channel,payload)=>h.guest.push({channel,payload});
  const sending=h.bridge.confirm({requestId:request.id,action:'send'});
  const rejected=assert.rejects(sending,/取消/);
  const cancellation=h.bridge.confirm({requestId:request.id,action:'cancel'});
  const cancelRejected=assert.rejects(cancellation,/无法撤回/);
  const command=h.commands('cancel').at(-1);
  h.emit('command-result',{commandId:command.commandId,ok:false,submitted:true,error:'提交已触发，无法撤回'});
  await rejected;await cancelRejected;
  assert.equal(h.host.at(-1).stage,'cancel-failed');
  await assert.rejects(h.bridge.confirm({requestId:request.id,action:'cancel'}),/无法撤回/);
});

test('四保留平台原生非汉字不接受发送翻译请求，范围外与辅助发送跳过规则保留',async t=>{
  const {skipOutgoingTranslation}=require('../src/chat-bridge.cjs');
  for(const text of ['12345','https://example.com/path','demo@example.com','ABCD1234567890','😀']){
    assert.equal(skipOutgoingTranslation(text),true);
    for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z']){const h=harness(t);h.account.platform=platform;h.account.translation.to='en';h.emit('ready',{pageToken:'native-nonhan-test-page'});
      await assert.rejects(h.prepare({text}),/直接由网页发送/);assert.equal(h.calls.length,0);assert.equal(h.commands('send').length,0);assert.equal(h.commands('stage').length,0);}
  }
  const h=harness(t);h.account.platform='google-voice';h.account.translation.to='en';await h.prepare({text:'https://example.com/path'});assert.equal(h.calls.length,1);
  assert.equal(skipOutgoingTranslation('Hello 12345'),false);assert.equal(skipOutgoingTranslation('hello@example.com with context'),false);
});

test('跨会话星标只读使用来源peer的语言和服务；不要求星标页有发送上下文',async t=>{
  const h=harness(t);h.account.platform='whatsapp';h.webContents.mainFrame.url='https://web.whatsapp.com/';h.emit('ready',{pageToken:'starred-unit-page'});
  h.record.context={conversationId:'',conversationKey:'',conversationType:'unknown'};
  const subjects=[],remote='15550000000@lid';h.bridge.getTranslation=(_id,peer)=>peer===remote?{...h.account.translation,from:'fr',to:'de'}:h.account.translation;
  h.bridge.getService=(_id,peer)=>peer===remote?{provider:'openai',endpoint:'https://api.example.test/v1',model:'unit-model'}:h.service;
  h.bridge.translate=async(input,_record,subject)=>{subjects.push({input,subject});return {text:'Quelltext übersetzt'};};
  const payload={pageToken:'starred-unit-page',direction:'incoming',text:'Bonjour',star:true,isOld:true,sourceConversationId:remote,sourceConversationKey:'whatsapp:'+remote,sourceConversationType:'private'};
  assert.deepEqual(await h.invoke(payload),{text:'Quelltext übersetzt',provider:'openai'});
  assert.equal(subjects[0].input.from,'fr');assert.equal(subjects[0].input.to,'de');assert.equal(subjects[0].subject.conversationId,remote);assert.equal(h.record.context.conversationKey,'');assert.equal(h.commands('send').length,0);
  assert.deepEqual(await h.invoke(payload),{text:'Quelltext übersetzt',provider:'openai'});assert.equal(subjects.length,1);
  for(const invalid of [{...payload,star:false},{...payload,sourceConversationKey:'whatsapp:other'},{...payload,sourceConversationType:'group'},{...payload,sourceConversationId:'not-a-native-peer'}])await assert.rejects(h.invoke(invalid),/来源未确认/);
  h.webContents.mainFrame.url='https://untrusted.invalid/';await assert.rejects(h.invoke(payload),/来源页面/);
});

test('跨星标来源组策略及进行中配置变化仍阻断，后台展示不授予发送能力',async t=>{
  const wait=deferred(),h=harness(t,()=>wait.promise);h.account.platform='whatsapp-pure';h.webContents.mainFrame.url='https://web.whatsapp.com/';h.emit('ready',{pageToken:'starred-unit-page'});
  const payload={pageToken:'starred-unit-page',direction:'self',text:'Public star',star:true,sourceConversationId:'15550000000@lid',sourceConversationKey:'whatsapp-pure:15550000000@lid',sourceConversationType:'private'};
  h.record.context={conversationId:'',conversationKey:'',conversationType:'unknown'};
  assert.deepEqual(await h.invoke({...payload,sourceConversationId:'123-456@g.us',sourceConversationKey:'whatsapp-pure:123-456@g.us',sourceConversationType:'group'}),{code:-777,manual:'received',text:''});
  const operation=h.invoke(payload),rejection=assert.rejects(operation,/配置|变化|取消/);await new Promise(setImmediate);h.bridge.update();wait.resolve({text:'Late text'});await rejection;
  assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Public star'),undefined);
  await assert.rejects(h.bridge.prepare(h.record,{pageToken:h.record.pageToken,text:'不能从星标页发送',draftId:'star-send',conversationId:'',conversationKey:''}),/可识别/);assert.equal(h.commands('send').length,0);
});

test('提示词缓存按稳定身份侧文件隔离，默认/自定义/恢复默认与反向写入不混用',async t=>{
  const fs=require('node:fs'),path=require('node:path'),directory=fs.mkdtempSync(path.join(path.resolve(__dirname,'../output'),'free-prompt-cache-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const cacheFile=path.join(directory,'translation-cache.json');let identity='';
  const h=harness(t,async({text})=>({text:(identity?'custom:':'default:')+text}),{cacheFile,getCacheIdentity:()=>identity,settings:{historyTranslation:true}});h.account.platform='whatsapp';h.emit('ready',{pageToken:'wa-unit-page-token'});
  const payload={...incoming('Public text'),pageToken:'wa-unit-page-token',timestamp:Date.now()/1000,star:false};
  assert.equal((await h.invoke(payload)).text,'default:Public text');await h.bridge.flushCaches();const defaultFile=h.bridge.cacheFor(h.record).file,defaultBytes=fs.readFileSync(defaultFile,'utf8');
  identity='a'.repeat(64);h.bridge.update();assert.equal((await h.invoke(payload)).text,'custom:Public text');await h.bridge.flushCaches();assert.equal(fs.readFileSync(defaultFile,'utf8'),defaultBytes);
  const sidecar=h.bridge.cacheFor(h.record).file;assert.notEqual(sidecar,defaultFile);assert.ok(fs.existsSync(sidecar));
  await h.prepare({text:'公开反向原文'});assert.equal(h.bridge.cacheFor(h.record).get('en','zh','custom:公开反向原文'),'公开反向原文');
  identity='';h.bridge.update();assert.equal((await h.invoke(payload)).text,'default:Public text');assert.equal(h.calls.length,3);
  const reopened=harness(t,async()=>{throw Error('Should reuse persisted prompt cache');},{cacheFile,getCacheIdentity:()=>'a'.repeat(64),settings:{historyTranslation:true}});reopened.account.platform='whatsapp';reopened.emit('ready',{pageToken:'wa-unit-page-token'});assert.equal((await reopened.invoke(payload)).text,'custom:Public text');
});

for(const initial of [false,true])test(`句号设置${initial}双向切换按已处理译文分缓存，重启复用且清理兼容历史文件`,async t=>{
  const fs=require('node:fs'),path=require('node:path'),directory=fs.mkdtempSync(path.join(path.resolve(__dirname,'../output'),'free-cache-format-'));
  const instances=[],cacheFile=path.join(directory,'translation-cache.json'),oldPrompt='a'.repeat(64),legacySidecar=path.join(directory,'translation-cache.prompt-'+oldPrompt+'.json');
  t.after(async()=>{for(const h of instances){h.bridge.close();await h.bridge.closeCaches();}fs.rmSync(directory,{recursive:true,force:true});});
  const text='Public punctuation source',legacy=JSON.stringify({'en->zh':{[text]:'Unknown legacy formatted value'}});
  fs.writeFileSync(cacheFile,legacy);fs.writeFileSync(legacySidecar,legacy);
  const make=removeEndpoint=>{
    let h;h=whatsappHarness(t,'whatsapp',async()=>({text:h.settings.removeEndpoint?'Public translation':'Public translation.'}),{cacheFile,getCacheIdentity:()=>oldPrompt,settings:{removeEndpoint,historyTranslation:true}});
    instances.push(h);return h;
  };
  const expected=removeEndpoint=>removeEndpoint?'Public translation':'Public translation.',h=make(initial),payload=h.message(text),files=new Set();
  for(const setting of [initial,!initial,initial,!initial]){
    h.settings.removeEndpoint=setting;h.bridge.update();
    assert.equal((await h.invoke(payload)).text,expected(setting));
    assert.equal((await h.invoke(payload)).text,expected(setting),'同一设置相同消息不再调用API');
    files.add(h.bridge.cacheFor(h.record).file);
  }
  assert.equal(h.calls.length,2);assert.equal(files.size,2);await h.bridge.flushCaches();
  assert.equal(fs.readFileSync(cacheFile,'utf8'),legacy);assert.equal(fs.readFileSync(legacySidecar,'utf8'),legacy,'历史格式不猜测迁移、不覆盖');
  h.bridge.close();await h.bridge.closeCaches();
  const reopened=make(initial);
  for(const setting of [initial,!initial]){reopened.settings.removeEndpoint=setting;reopened.bridge.update();assert.equal((await reopened.invoke(reopened.message(text))).text,expected(setting));}
  assert.equal(reopened.calls.length,0,'重启后两种格式均从自己的持久缓存恢复');
  await reopened.bridge.clearCache();
  for(const file of [cacheFile,legacySidecar,...files])assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{},'显式清理同时覆盖历史和当前格式命名空间');
  assert.equal((await reopened.invoke(reopened.message(text))).text,expected(!initial));assert.equal(reopened.calls.length,1);
});

function captionPayload(h,text='公开附言'){
  h.account.platform='whatsapp';h.webContents.mainFrame.url='https://web.whatsapp.com/';h.emit('ready',{pageToken:'caption-host-page'});
  const peer='15550000000@lid';h.record.context={conversationId:peer,conversationKey:'whatsapp:'+peer,conversationType:'private'};
  return {pageToken:h.record.pageToken,configRevision:h.record.chatConfigRevision,requestId:'caption-request-id',conversationId:peer,conversationKey:'whatsapp:'+peer,conversationType:'private',text};
}
test('附言服务具体失败同时送达现有桌面错误提示，不吞错也不产生发送命令',async t=>{
  const h=harness(t,async()=>{throw Error('Public service 429; try later');}),payload=captionPayload(h);
  await assert.rejects(h.caption(payload),/Public service 429; try later/);
  const notice=h.host.find(value=>value.stage==='blocked'&&value.code==='caption-failed');
  assert.equal(notice.accountId,h.account.id);assert.match(notice.error,/Public service 429; try later/);
  assert.equal(h.commands('send').length,0);assert.equal(h.bridge.captionRequests.size,0);
});

test('群频道附言停用翻译按原文返回且独立禁中文，四平台身份仍严格验证',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])for(const kind of ['group','channel'])for(const outgoing of [false,true])for(const prohibitChinese of [false,true])await t.test(`${platform}/${kind}/${outgoing}/${prohibitChinese}`,async t=>{
    const h=harness(t,async()=>{throw Error('Disabled group captions must not call an API');});captionPayload(h);
    const wa=platform.startsWith('whatsapp'),peer=wa?(kind==='group'?'123-456@g.us':'77777@newsletter'):'-1001';
    h.account.platform=platform;Object.assign(h.account.translation,{outgoing,group:false,prohibitChinese});h.webContents.mainFrame.url=wa?'https://web.whatsapp.com/':'https://web.telegram.org/'+(platform==='telegram-k'?'k':'a')+'/';
    h.record.context={conversationId:peer,conversationKey:platform+':'+peer,conversationType:kind};
    const payload={pageToken:h.record.pageToken,configRevision:h.record.chatConfigRevision,requestId:'public-group-caption',conversationId:peer,conversationKey:platform+':'+peer,conversationType:kind,text:'公开附言'};
    if(prohibitChinese)await assert.rejects(h.caption(payload),/汉字/);else assert.deepEqual(await h.caption(payload),{text:payload.text,translated:false,skipped:true});
    assert.deepEqual(await h.caption({...payload,text:'Public unchanged caption'}),{text:'Public unchanged caption',translated:false,skipped:true});
    await assert.rejects(h.caption({...payload,pageToken:'wrong-page'}),/页面|配置/);await assert.rejects(h.caption({...payload,conversationType:'unknown'}),/目标/);
    assert.equal(h.calls.length,0);assert.equal(h.commands('send').length,0);assert.equal(h.bridge.captionRequests.size,0);
  });
});

test('附件附言handler固定来源及有限能力，译后返回不向平台发任何send命令',async t=>{
  const h=harness(t,async()=>({text:'Public translated caption'})),payload=captionPayload(h),result=await h.caption(payload);
  assert.deepEqual(result,{text:'Public translated caption',translated:true});assert.equal(h.calls.length,1);assert.equal(h.commands('send').length,0);
  assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Public translated caption'),'公开附言');
  for(const change of [{pageToken:'old-page'},{configRevision:0},{conversationId:'other-peer'},{conversationKey:'wrong-peer'},{path:'C:/not-allowed'},{text:'x'.repeat(12001)}])await assert.rejects(h.caption({...payload,...change}));
  await assert.rejects(h.caption(payload,{sender:h.webContents,senderFrame:{url:h.webContents.mainFrame.url}}),/无权/);
  h.webContents.mainFrame.url='https://untrusted.invalid/';await assert.rejects(h.caption(payload),/所属网页/);
});
for(const platform of ['telegram-k','telegram-z'])test(platform+'附言按当前原生context区分私聊群与频道，不用负号猜群',async t=>{
  for(const [id,kind]of [['1001','private'],['-2001','group'],['-2002','channel']])await t.test(kind,async t=>{
    const h=harness(t,async()=>({text:'Public native caption'}));captionPayload(h);
    h.account.platform=platform;h.account.translation.group=true;h.webContents.mainFrame.url='https://web.telegram.org/'+(platform==='telegram-k'?'k':'a')+'/';
    h.record.context={conversationId:id,conversationKey:platform+':'+id,conversationType:kind};
    const payload={pageToken:h.record.pageToken,configRevision:h.record.chatConfigRevision,requestId:'native-caption-request',conversationId:id,conversationKey:platform+':'+id,conversationType:kind,text:'公开原生附言'};
    assert.equal((await h.caption(payload)).text,'Public native caption');assert.equal(h.calls.length,1);assert.equal(h.commands('send').length,0);
    for(const mismatch of [kind==='private'?'group':'private','unknown'])await assert.rejects(h.caption({...payload,conversationType:mismatch}),/目标/);
    h.record.context.conversationType='unknown';await assert.rejects(h.caption(payload),/未可靠识别/);
    h.record.context={conversationId:'-9999',conversationKey:platform+':-9999',conversationType:'channel'};await assert.rejects(h.caption(payload),/未可靠识别/);
    assert.equal(h.calls.length,1);
  });
});
test('附言API失败、禁汉字和请求期间对象/配置变化均失败且无原文回退',async t=>{
  for(const mutation of ['api','han','context','config','selection']){
    const wait=deferred(),h=harness(t,()=>wait.promise),payload=captionPayload(h);h.account.translation.prohibitChinese=true;
    const operation=h.caption(payload),rejection=assert.rejects(operation,/未完成|保留/);await new Promise(setImmediate);
    if(mutation==='api')wait.reject(new Error('Provider secret error'));
    else{if(mutation==='context')h.record.context.conversationId='other-peer';else if(mutation==='config')h.bridge.update();else if(mutation==='selection')h.select(null);wait.resolve({text:mutation==='han'?'还是中文':'Translated caption'});}
    await rejection;assert.equal(h.commands('send').length,0);assert.equal(h.bridge.captionRequests.size,0);assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Translated caption'),undefined);
  }
});
test('手动附言空白、数字/URL/邮箱以及关闭发送翻译都不调用API',async t=>{
  for(const text of ['','  ','12345','https://example.com','unit@example.com']){
    const h=harness(t),payload=captionPayload(h,text);assert.deepEqual(await h.caption(payload),{text,translated:false,skipped:true});assert.equal(h.calls.length,0);
  }
  const h=harness(t),payload=captionPayload(h);h.account.translation.outgoing=false;assert.equal((await h.caption(payload)).skipped,true);assert.equal(h.calls.length,0);
});

test('独立禁止中文：收发关闭或语言选择非中文也拒绝原始附件汉字，无API或发送',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z']){
    const h=harness(t),payload=captionPayload(h,'https://example.invalid/中文');h.account.platform=platform;
    if(['telegram-k','telegram-z'].includes(platform))payload.conversationId='123456';payload.conversationKey=platform+':'+payload.conversationId;
    h.webContents.mainFrame.url=['telegram-k','telegram-z'].includes(platform)?'https://web.telegram.org/'+(platform==='telegram-k'?'k':'a')+'/':'https://web.whatsapp.com/';h.record.context={conversationId:payload.conversationId,conversationKey:payload.conversationKey,conversationType:'private'};
    Object.assign(h.account.translation,{outgoing:false,incoming:false,prohibitChinese:true,to:'en',outgoingTo:'ja'});
    await assert.rejects(h.caption(payload),/汉字/);assert.equal(h.calls.length,0);assert.equal(h.commands('send').length,0);
    payload.text='Public caption 😀';assert.deepEqual(await h.caption(payload),{text:payload.text,translated:false,skipped:true});assert.equal(h.calls.length,0);
    h.account.translation.prohibitChinese=false;payload.text='中文';assert.equal((await h.caption(payload)).text,'中文');
  }
});

test('含汉字URL原生文字走翻译两步且最终禁汉字，附件跳过API也不能放行',async t=>{
  const h=harness(t),payload=captionPayload(h,'https://example.invalid/中文');h.account.translation.prohibitChinese=true;
  await assert.rejects(h.caption(payload),/汉字/);assert.equal(h.calls.length,0);assert.equal(h.commands('send').length,0);
  const textHarness=harness(t);textHarness.account.platform='telegram-k';textHarness.account.translation.prohibitChinese=true;textHarness.emit('ready',{pageToken:'native-han-url-page'});
  const request=await textHarness.prepare({text:'https://example.invalid/中文'});assert.equal(request.translationRule,undefined);assert.equal(textHarness.calls.length,1);assert.equal(textHarness.commands('stage').length,1);
  await assert.rejects(textHarness.bridge.confirm({requestId:request.id,action:'send'}),/汉字/);assert.equal(textHarness.commands('send').length,0);assert.equal(textHarness.bridge.pending.get(request.id).original,'https://example.invalid/中文');
});

test('重启默认提示词后清缓存也清未加载sidecar，只认本应用文件名并保留其他文件',async t=>{
  const fs=require('node:fs'),path=require('node:path'),directory=fs.mkdtempSync(path.join(path.resolve(__dirname,'../output'),'free-prompt-clear-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));const cacheFile=path.join(directory,'translation-cache.json'),identity='b'.repeat(64);
  const a=harness(t,async()=>({text:'Old custom result'}),{cacheFile,getCacheIdentity:()=>identity,settings:{historyTranslation:true}});a.account.platform='whatsapp';a.emit('ready',{pageToken:'clear-sidecar-page'});
  const payload={...incoming('Public caption'),pageToken:'clear-sidecar-page'};await a.invoke(payload);
  const unrelated=path.join(directory,'settings.json'),almost=path.join(directory,'translation-cache.prompt-not-owned.json');fs.writeFileSync(unrelated,'must keep settings');fs.writeFileSync(almost,'must keep unknown');
  const restarted=harness(t,async()=>({text:'New custom result'}),{cacheFile,settings:{historyTranslation:true}});restarted.account.platform='whatsapp';restarted.emit('ready',{pageToken:'clear-sidecar-page'});assert.equal(restarted.bridge.translationCaches.size,1);
  await restarted.bridge.clearCache();restarted.bridge.getCacheIdentity=()=>identity;assert.equal((await restarted.invoke(payload)).text,'New custom result');assert.equal(restarted.calls.length,1);
  assert.equal(fs.readFileSync(unrelated,'utf8'),'must keep settings');assert.equal(fs.readFileSync(almost,'utf8'),'must keep unknown');
});

test('清提示词缓存拒绝同名硬链接/链接目录，不改链接目标或默认缓存',t=>{
  const fs=require('node:fs'),path=require('node:path'),directory=fs.mkdtempSync(path.join(path.resolve(__dirname,'../output'),'free-prompt-links-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));const cacheFile=path.join(directory,'translation-cache.json'),foreign=path.join(directory,'foreign.json'),sidecar=path.join(directory,'translation-cache.prompt-'+'c'.repeat(64)+'.json');
  fs.writeFileSync(cacheFile,'{}');fs.writeFileSync(foreign,'keep linked target');fs.linkSync(foreign,sidecar);
  const h=harness(t,undefined,{cacheFile});assert.throws(()=>h.bridge.clearCache(),/链接/);assert.equal(fs.readFileSync(foreign,'utf8'),'keep linked target');assert.equal(fs.readFileSync(cacheFile,'utf8'),'{}');
  h.bridge.getCacheIdentity=()=>'c'.repeat(64);const currentFile=h.bridge.cacheFor(h.record).file;assert.notEqual(currentFile,sidecar);
  fs.linkSync(foreign,currentFile);
  const reopened=harness(t,undefined,{cacheFile,getCacheIdentity:()=>'c'.repeat(64)});assert.throws(()=>reopened.bridge.cacheFor(reopened.record),/链接/);assert.equal(fs.readFileSync(foreign,'utf8'),'keep linked target');
});

test('Windows清缓存识别同一命名空间的大写hash路径别名',async t=>{
  if(process.platform!=='win32')return;
  const fs=require('node:fs'),path=require('node:path'),directory=fs.mkdtempSync(path.join(path.resolve(__dirname,'../output'),'free-prompt-upper-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));const cacheFile=path.join(directory,'translation-cache.json'),sidecar=path.join(directory,'translation-cache.prompt-'+'D'.repeat(64)+'.json');
  fs.writeFileSync(sidecar,JSON.stringify({'en->zh':{'Public input':'Old uppercase alias result'}}));
  const h=harness(t,undefined,{cacheFile});await h.bridge.clearCache();h.bridge.getCacheIdentity=()=>'d'.repeat(64);assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Public input'),undefined);
});

for(const platform of ['telegram-k','telegram-z'])test(platform+' 接收翻译拒绝缺失/旧pageToken，当前页正常翻译',async t=>{
  const h=harness(t);h.account.platform=platform;h.emit('ready',{pageToken:'public-current-tg-page'});
  for(const direction of ['incoming','self'])for(const pageToken of [undefined,'public-old-tg-page'])await assert.rejects(h.invoke({...incoming('Old Telegram text'),direction,pageToken}),/消息所属页面已变化/);
  assert.equal(h.calls.length,0);
  assert.equal((await h.invoke({...incoming('Current Telegram text'),pageToken:h.record.pageToken})).text,'译文：Current Telegram text');assert.equal(h.calls.length,1);
});

for(const platform of ['telegram-k','telegram-z'])for(const reuseToken of [false,true])test(`${platform} 等待缓存清理前绑定页面代次，导航后${reuseToken?'即使token重复也':'仍'}拒绝旧请求`,async t=>{
  const h=harness(t),clearing=deferred();h.account.platform=platform;h.emit('ready',{pageToken:'public-old-tg-page'});
  h.bridge.cacheClearTask=clearing.promise;
  const payload={...incoming('Old waiting Telegram text'),pageToken:h.record.pageToken},old=h.invoke(payload),rejected=assert.rejects(old,/消息所属页面已变化/);
  await new Promise(setImmediate);assert.equal(h.calls.length,0);
  h.bridge.beginNavigation(h.record);h.bridge.commitNavigation(h.record);h.emit('ready',{pageToken:reuseToken?payload.pageToken:'public-new-tg-page'});
  const fresh=h.invoke({...incoming('Fresh waiting Telegram text'),pageToken:h.record.pageToken});
  await new Promise(setImmediate);assert.equal(h.calls.length,0);
  clearing.resolve();await rejected;assert.equal((await fresh).text,'译文：Fresh waiting Telegram text');h.bridge.cacheClearTask=null;
  assert.equal(h.calls.length,1);assert.equal(h.calls[0].text,'Fresh waiting Telegram text');assert.equal(h.record.chatInFlight,0);
  assert.equal(h.bridge.cacheFor(h.record).get('auto','zh',payload.text),undefined);assert.equal(h.commands('send').length,0);
});

test('TG K/Z成功重译更新同配置的自动缓存，失败重译保留上一结果',async t=>{
  for(const platform of ['telegram-k','telegram-z']){
    let count=0,fail=false;const h=harness(t,async()=>{if(fail)throw Error('Fixture service failure');return{text:'Public result '+(++count)};});h.account.platform=platform;h.emit('ready',{pageToken:'public-retry-page'});
    const payload={...incoming('Repeated public text'),pageToken:h.record.pageToken};
    const first=await h.invoke(payload),retry=await h.invoke({...payload,retry:true}),next=await h.invoke(payload);
    assert.equal(first.text,'Public result 1');assert.equal(retry.text,'Public result 2');assert.equal(next.text,'Public result 2');assert.equal(count,2);
    fail=true;await assert.rejects(h.invoke({...payload,retry:true}));assert.equal((await h.invoke(payload)).text,'Public result 2');assert.equal(count,2);
  }
});

test('TG重译显式provider覆盖不串到自动服务，也不跨对象或提示词配置',async t=>{
  let count=0;const h=harness(t,async()=>({text:'Configured '+(++count)}),{translateOverride:async(_input,_record,provider)=>({text:'Override '+provider})});h.account.platform='telegram-k';h.emit('ready',{pageToken:'public-retry-page'});
  const payload={...incoming('Public scoped text'),pageToken:h.record.pageToken};assert.equal((await h.invoke(payload)).text,'Configured 1');assert.equal((await h.invoke({...payload,retry:true,actionSwitchType:'gpt'})).text,'Override openai');assert.equal((await h.invoke(payload)).text,'Configured 1');
  h.emit('context',{conversationId:'peer-b',conversationKey:'conversation-b',conversationType:'private'});assert.equal((await h.invoke({...payload,conversationId:'peer-b',conversationKey:'conversation-b'})).text,'Configured 2');
  h.service.prompt='New prompt identity';h.bridge.update();assert.equal((await h.invoke({...payload,conversationId:'peer-b',conversationKey:'conversation-b'})).text,'Configured 3');
});

test('TG成功重译后迟到旧自动请求不覆盖更新缓存',async t=>{
  const old=deferred(),fresh=deferred();let count=0;const h=harness(t,()=>++count===1?old.promise:fresh.promise);h.account.platform='telegram-z';h.emit('ready',{pageToken:'public-retry-page'});
  const payload={...incoming('Concurrent public text'),pageToken:h.record.pageToken},first=h.invoke(payload),oldOutcome=first.then(value=>({ok:true,value}),error=>({ok:false,error}));await new Promise(setImmediate);
  const retry=h.invoke({...payload,retry:true});await new Promise(setImmediate);fresh.resolve({text:'Latest explicit result'});assert.equal((await retry).text,'Latest explicit result');
  old.resolve({text:'Late obsolete result'});assert.equal((await oldOutcome).ok,false);assert.equal((await h.invoke(payload)).text,'Latest explicit result');assert.equal(count,2);
});

test('只有当前页绑定的caption-cancel能释放发送队列，迟到HTTP结果不能回填或写缓存',async t=>{
  const wait=deferred();let signal;const h=harness(t,input=>{signal=input.signal;return wait.promise;}),payload=captionPayload(h),operation=h.caption(payload),rejection=assert.rejects(operation,/未完成|保留/);await new Promise(setImmediate);
  assert.equal(h.bridge.translationQueue.active(h.record,'outgoing'),1);
  for(const invalid of [{pageToken:'other-page',requestId:payload.requestId},{pageToken:payload.pageToken,requestId:'other-request'},{pageToken:payload.pageToken,requestId:payload.requestId,path:'not-allowed'}])h.emit('caption-cancel',invalid);
  h.emit('caption-cancel',{pageToken:payload.pageToken,requestId:payload.requestId},{sender:h.webContents,senderFrame:{}});assert.equal(signal.aborted,false);
  h.emit('caption-cancel',{pageToken:payload.pageToken,requestId:payload.requestId});await rejection;assert.equal(signal.aborted,true);assert.equal(h.bridge.translationQueue.active(h.record,'outgoing'),0);assert.equal(h.bridge.captionRequests.size,0);
  wait.resolve({text:'Late cancelled caption'});await new Promise(setImmediate);assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Late cancelled caption'),undefined);assert.equal(h.commands('send').length,0);
});

function diskCacheHarness(t,translator,options={}){
  const fs=require('node:fs'),path=require('node:path'),directory=fs.mkdtempSync(path.join(path.resolve(__dirname,'../output'),'free-cache-async-'));
  const h=whatsappHarness(t,'whatsapp',translator,{...options,cacheFile:path.join(directory,'translation-cache.json')});
  t.after(async()=>{h.bridge.close();await h.bridge.closeCaches();fs.rmSync(directory,{recursive:true,force:true});});return{...h,directory,cacheFile:h.bridge.cacheFor(h.record).file};
}
function holdCacheWrite(h){
  const entered=deferred(),release=deferred(),original=h.bridge.cacheWriter.replace.bind(h.bridge.cacheWriter);let count=0;
  h.bridge.cacheWriter.replace=async(...args)=>{if(++count===1){entered.resolve(args);await release.promise;}return original(...args);};
  return{entered:entered.promise,release:release.resolve};
}
test('Bridge全部提示词命名空间共享一个写入器，prepare预热且flush不提前完成',async t=>{
 const h=diskCacheHarness(t),identity='a'.repeat(64);await h.bridge.prepareCaches();const worker=h.bridge.cacheWriter.worker;
 await h.invoke(h.message('Default namespace'));h.bridge.getCacheIdentity=()=>identity;await h.invoke(h.message('Prompt namespace'));h.bridge.getCacheIdentity=()=>'b'.repeat(64);await h.invoke(h.message('Second prompt namespace'));await h.bridge.flushCaches();
 assert.equal(h.bridge.translationCaches.size,4);assert.equal(h.bridge.cacheWriter.worker,worker);assert.ok([...h.bridge.translationCaches.values()].every(cache=>cache.writer===h.bridge.cacheWriter));assert.equal(h.bridge.cacheWriter.sequence,3);
});
test('incoming成功立即返回且不等待缓存写盘，随后切换或配置变化不触发第二次显示',async t=>{
 for(const mutation of ['page','config','readonly'])await t.test(mutation,async t=>{
  const h=diskCacheHarness(t),hold=holdCacheWrite(h),result=await h.invoke(h.message('Late cached result'));assert.equal(result.text,'译文：Late cached result');
  assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Late cached result'),result.text);const saving=h.bridge.flushCaches();await hold.entered;
  if(mutation==='page')h.record.chatRevision++;else if(mutation==='config')h.bridge.update();else h.settings.readOnlyInspection=true;
  hold.release();await saving;assert.equal(h.calls.length,1);assert.equal(h.commands('send').length,0);assert.equal(h.host.length,0);
 });
});
test('清空与在途缓存写串行，新请求等待清空而不复活旧结果',async t=>{
 const fs=require('node:fs'),h=diskCacheHarness(t),hold=holdCacheWrite(h);await h.invoke(h.message('Old before clear'));const saving=h.bridge.flushCaches();await hold.entered;
 const generation=h.bridge.cacheGeneration,clearing=h.bridge.clearCache();assert.equal(h.bridge.cacheGeneration,generation+1);
 const fresh=h.invoke(h.message('Fresh after clear'));await new Promise(setImmediate);assert.equal(h.calls.length,1);
 hold.release();await saving;await clearing;await fresh;await h.bridge.flushCaches();
 const onDisk=JSON.parse(fs.readFileSync(h.cacheFile,'utf8'));assert.equal(onDisk['en->zh']['Old before clear'],undefined);assert.equal(onDisk['en->zh']['Fresh after clear'],'译文：Fresh after clear');
});
test('显式重译立即显示，随后磁盘保存期间旧HTTP不能覆盖新缓存或返回旧译文',async t=>{
 const operations=[],h=diskCacheHarness(t,()=>{const p=deferred();operations.push(p);return p.promise;}),hold=holdCacheWrite(h),text='Retry disk race';
 const old=h.invoke(h.message(text)),oldRejected=assert.rejects(old,/重译|丢弃/);await new Promise(setImmediate);
 const retry=h.invoke(h.message(text,{retry:true}));await new Promise(setImmediate);operations[1].resolve({text:'Fresh explicit result'});assert.equal((await retry).text,'Fresh explicit result');const saving=h.bridge.flushCaches();await hold.entered;
 operations[0].resolve({text:'Stale automatic result'});await oldRejected;hold.release();await saving;assert.equal(h.bridge.cacheFor(h.record).get('en','zh',text),'Fresh explicit result');assert.equal((await h.invoke(h.message(text))).text,'Fresh explicit result');
});
test('发送译文反向缓存的await后再次检查草稿、配置、账号和缓存代际，不晚填或发送',async t=>{
 for(const mutation of ['draft','config','selection','clear','service','readonly'])await t.test(mutation,async t=>{
  const h=diskCacheHarness(t),hold=holdCacheWrite(h),pending=h.prepare();await hold.entered;
  let clearing;if(mutation==='draft')h.bridge.invalidate(h.record.id,'new draft');else if(mutation==='config')h.bridge.update();else if(mutation==='selection')h.select(null);else if(mutation==='service')h.service.model='changed-model';else if(mutation==='readonly')h.settings.readOnlyInspection=true;else clearing=h.bridge.clearCache();
  hold.release();await pending;if(clearing)await clearing;
  assert.equal(h.commands('stage').length,0);assert.equal(h.commands('send').length,0);assert.equal(h.host.some(event=>event.stage==='ready'||event.stage==='sent'),false);
 });
});
test('附件附言反向缓存等待期间取消不返回译文、不发消息',async t=>{
 const h=diskCacheHarness(t),payload=captionPayload(h),hold=holdCacheWrite(h),pending=h.caption(payload),rejected=assert.rejects(pending,/未完成|保留/);await hold.entered;
 h.emit('caption-cancel',{pageToken:payload.pageToken,requestId:payload.requestId});hold.release();await rejected;assert.equal(h.commands('send').length,0);assert.equal(h.bridge.captionRequests.size,0);
});
test('来信缓存IO失败保留已显示译文并单独警告，发送反向缓存仍按ACK保护',async t=>{
 const fs=require('node:fs'),h=diskCacheHarness(t);fs.mkdirSync(h.cacheFile+'.tmp');
 assert.equal((await h.invoke(h.message('Failed cache write'))).text,'译文：Failed cache write');await assert.rejects(h.bridge.flushCaches(),/缓存保存失败/);assert.match(h.cacheStates.at(-1).message,/缓存保存失败/);
 assert.equal(h.bridge.cacheFor(h.record).get('en','zh','Failed cache write'),'译文：Failed cache write');assert.equal((await h.invoke(h.message('Failed cache write'))).text,'译文：Failed cache write');assert.equal(h.calls.length,1,'保存失败后同消息不再次请求API');
 await h.prepare();assert.equal(h.host.at(-1).stage,'error');assert.match(h.host.at(-1).error,/缓存保存失败/);assert.equal(h.commands('stage').length,0);assert.equal(h.commands('send').length,0);
 fs.rmdirSync(h.cacheFile+'.tmp');await h.bridge.flushCaches();assert.equal(h.cacheStates.at(-1),null);await h.bridge.clearCache();assert.equal((await h.invoke(h.message('Recovered cache write'))).text,'译文：Recovered cache write');
});
test('退出停接收后closeCaches等待在途真实写盘并关闭唯一线程',async t=>{
 const fs=require('node:fs'),h=diskCacheHarness(t),hold=holdCacheWrite(h);assert.equal((await h.invoke(h.message('Closing persistence'))).text,'译文：Closing persistence');
 h.bridge.close();let done=false;const close=h.bridge.closeCaches().then(()=>{done=true;});await hold.entered;await new Promise(setImmediate);assert.equal(done,false);hold.release();await close;
 assert.equal(h.bridge.cacheWriter.worker,null);assert.equal(JSON.parse(fs.readFileSync(h.cacheFile,'utf8'))['en->zh']['Closing persistence'],'译文：Closing persistence');await assert.rejects(h.invoke(h.message('After close')),/退出|关闭/);
});

test('多个提示词缓存分别保存失败时，恢复一个文件不能清掉另一个文件的全局警告',async t=>{
 const fs=require('node:fs'),path=require('node:path'),h=diskCacheHarness(t),first=h.bridge.cacheFor(h.record);h.bridge.getCacheIdentity=()=>'a'.repeat(64);const second=h.bridge.cacheFor(h.record);
 fs.mkdirSync(first.file+'.tmp');fs.mkdirSync(second.file+'.tmp');first.remember('en','zh','One','一');second.remember('en','zh','Two','二');
 await assert.rejects(first.flush(),/缓存保存失败/);await assert.rejects(second.flush(),/缓存保存失败/);assert.equal(h.bridge.cacheErrors.size,2);
 fs.rmdirSync(first.file+'.tmp');await first.flush();assert.equal(h.bridge.cacheErrors.size,1);assert.ok(h.cacheStates.at(-1) instanceof Error);
 fs.rmdirSync(second.file+'.tmp');await second.flush();assert.equal(h.bridge.cacheErrors.size,0);assert.equal(h.cacheStates.at(-1),null);assert.equal(JSON.parse(fs.readFileSync(second.file,'utf8'))['en->zh'].Two,'二');
});

for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z'])test(platform+' 已成功历史译文在账号及会话往返后复用，关闭开关仍隐藏',async t=>{
  const h=harness(t);h.account.platform=platform;h.account.translation.from='en';h.emit('ready',{pageToken:'public-return-cache-page'});
  const context={...h.record.context},payload={...incoming('Public translated history retained on return'),pageToken:h.record.pageToken,timestamp:h.record.historyBoundary/1000-1,star:false};
  assert.equal((await h.invoke({...payload,retry:true})).text,'译文：'+payload.text);assert.equal(h.calls.length,1);
  h.select('another-public-account');h.bridge.invalidate(h.account.id,'Public account switch');h.select(h.account.id);
  h.emit('context',{conversationId:'peer-b',conversationKey:'conversation-b',conversationType:'private'});h.emit('context',context);
  assert.equal((await h.invoke(payload)).text,'译文：'+payload.text,'a successful result must be restored before the history/manual gate');
  assert.equal(h.calls.length,1,'returning to the same message must not upload its original again');
  h.account.translation.incoming=false;h.bridge.update(h.account.id);
  assert.deepEqual(await h.invoke(payload),{code:-777,manual:'received',text:''});assert.equal(h.calls.length,1);
  h.account.translation.incoming=true;h.bridge.update(h.account.id);
  assert.equal((await h.invoke(payload)).text,'译文：'+payload.text);assert.equal(h.calls.length,1);
  await assert.rejects(h.invoke({...payload,pageToken:'obsolete-public-page'}),/页面已变化/);assert.equal(h.calls.length,1);
});

for(const platform of ['telegram-k','telegram-z'])test(platform+' 已保存的同账号同会话历史译文在新页面恢复，清理后仍执行历史规则',async t=>{
  const fs=require('node:fs'),path=require('node:path'),directory=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'flyme-tg-cache-return-'));
  const cacheFile=path.join(directory,'translation-cache.json'),options={cacheFile};
  let reopened;
  const first=harness(t,undefined,options);first.account.platform=platform;first.account.translation.from='en';first.emit('ready',{pageToken:'public-first-cache-page'});
  t.after(async()=>{if(reopened){reopened.bridge.close();await reopened.bridge.closeCaches();}fs.rmSync(directory,{recursive:true,force:true});});
  const payload={...incoming('Public durable Telegram history'),timestamp:first.record.historyBoundary/1000-1,pageToken:first.record.pageToken};
  assert.equal((await first.invoke({...payload,retry:true})).text,'译文：'+payload.text);await first.bridge.flushCaches();
  first.bridge.close();await first.bridge.closeCaches();
  reopened=harness(t,async()=>{throw Error('A durable result must not need the external service');},options);reopened.account.platform=platform;reopened.account.translation.from='en';reopened.emit('ready',{pageToken:'public-reopened-cache-page'});
  const current={...payload,pageToken:reopened.record.pageToken};
  assert.equal((await reopened.invoke(current)).text,'译文：'+payload.text);assert.equal(reopened.calls.length,0);
  await reopened.bridge.clearCache();assert.deepEqual(await reopened.invoke(current),{code:-888,manual:'old',text:''});assert.equal(reopened.calls.length,0);
  await assert.rejects(reopened.invoke(payload),/页面已变化/);assert.equal(reopened.calls.length,0);
});

for(const platform of ['telegram-k','telegram-z'])test(platform+' 稳定译文缓存隔离账号会话服务及语言，临时修订和密钥轮换仍复用',async t=>{
  const cases=[
    {name:'temporary config revision',reuse:true,change:h=>h.bridge.configure(h.record,{contextOnly:true})},
    {name:'API key rotation',reuse:true,change:h=>{h.service.apiKeyEncrypted='rotated-public-fixture-key';}},
    {name:'account',change:h=>{h.views.delete(h.record.id);h.account.id='account-b';h.record.id=h.account.id;h.views.set(h.record.id,h.record);h.select(h.record.id);}},
    {name:'conversation',change:(h,payload)=>{const next={conversationId:'peer-b',conversationKey:'conversation-b',conversationType:'private'};h.emit('context',next);Object.assign(payload,next);}},
    {name:'platform',change:h=>{h.account.platform=platform==='telegram-k'?'telegram-z':'telegram-k';}},
    {name:'provider',change:h=>{h.service.provider='gemini';}},
    {name:'endpoint',change:h=>{h.service.endpoint='https://another-public-fixture.invalid/v1';}},
    {name:'model',change:h=>{h.service.model='another-public-model';}},
    {name:'prompt',change:h=>{h.service.prompt='Another public translation preference';}},
    {name:'source language',change:h=>{h.account.translation.from='fr';}},
    {name:'target language',change:h=>{h.account.translation.to='es';}},
    {name:'original text',change:(_h,payload)=>{payload.text='Another public original';}}
  ];
  for(const scenario of cases)await t.test(scenario.name,async t=>{
    let translated=0;const h=harness(t,async()=>({text:'Public result '+ ++translated}));h.account.platform=platform;h.account.translation.from='en';
    Object.assign(h.service,{provider:'openai',endpoint:'https://public-fixture.invalid/v1',model:'public-model',prompt:'Public translation preference'});
    h.emit('ready',{pageToken:'public-scoped-cache-page'});
    const payload={...incoming('Public cached scope'),pageToken:h.record.pageToken,timestamp:h.record.historyBoundary/1000-1};
    assert.equal((await h.invoke({...payload,retry:true})).text,'Public result 1');
    scenario.change(h,payload);h.bridge.update(h.account.id);
    const result=await h.invoke(payload);
    if(scenario.reuse)assert.equal(result.text,'Public result 1');
    else assert.deepEqual(result,{code:-888,manual:'old',text:''},'untranslated historical scope must not inherit another scope result');
    assert.equal(h.calls.length,1,'a cache miss must still preserve manual-history rules');
  });
});

for(const platform of ['telegram-k','telegram-z'])test(platform+' 默认OpenAI译文与手动GPT助手通道即使provider相同也不混读',async t=>{
  let count=0;const h=harness(t,async()=>({text:'Public default translation '+ ++count}),{translateOverride:async()=>({text:'Public assistant override'})});
  h.account.platform=platform;Object.assign(h.service,{provider:'openai',endpoint:'https://public-translator.invalid/v1',model:'public-translator',prompt:''});h.emit('ready',{pageToken:'public-same-provider-page'});
  const payload={...incoming('Public same-provider scope'),pageToken:h.record.pageToken};
  assert.equal((await h.invoke(payload)).text,'Public default translation 1');
  assert.equal((await h.invoke({...payload,retry:true,actionSwitchType:'gpt'})).text,'Public assistant override');
  h.bridge.update(h.account.id);
  assert.equal((await h.invoke(payload)).text,'Public default translation 1','a manual assistant result must not overwrite the configured translator cache');assert.equal(count,1);
});

for(const platform of ['telegram-k','telegram-z'])test(platform+' 接收缓存不冒用旧无范围条目，也不覆盖WhatsApp及发送反向缓存',async t=>{
  const h=harness(t);h.account.platform=platform;h.account.translation.from='en';h.emit('ready',{pageToken:'public-legacy-cache-page'});
  const payload={...incoming('Public legacy shared text'),pageToken:h.record.pageToken,timestamp:h.record.historyBoundary/1000-1,star:false};
  const originalCache=h.bridge.cacheFor(h.record);originalCache.set('en','zh',payload.text,'Public original reverse cache');
  assert.deepEqual(await h.invoke(payload),{code:-888,manual:'old',text:''});assert.equal(h.calls.length,0,'unscoped historical text is not proof of a Telegram cache identity');
  assert.equal((await h.invoke({...payload,retry:true})).text,'译文：'+payload.text);assert.equal((await h.invoke(payload)).text,'译文：'+payload.text);assert.equal(h.calls.length,1);
  assert.equal(originalCache.get('en','zh',payload.text),'Public original reverse cache','Telegram display cannot overwrite the existing reverse-cache entry');
  h.account.platform='whatsapp';h.bridge.update(h.account.id);
  assert.equal((await h.invoke(payload)).text,'Public original reverse cache');assert.equal(h.calls.length,1,'existing WhatsApp cache behavior remains readable without another service call');
});

test('已提交的新文档不恢复旧文档challenge',t=>{const h=harness(t);h.webContents.isLoading=()=>false;h.emit('ready',{pageToken:'public-old-committed'});h.bridge.beginNavigation(h.record);h.bridge.commitNavigation(h.record);assert.equal(h.bridge.resumeNavigation(h.record),false);h.emit('ready',{pageToken:'public-new-committed'});assert.equal(h.record.pageToken,'public-new-committed');});
