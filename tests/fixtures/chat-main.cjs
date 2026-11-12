'use strict';
const { app, BrowserWindow, ipcMain, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { ChatBridge } = require('../../src/chat-bridge.cjs');
const {TelegramModuleService,registerTelegramModuleIPC}=require('../../src/telegram-module-service.cjs');
const moduleService=new TelegramModuleService();
app.setPath('userData', process.env.FREE_CHAT_TEST_PROFILE);
app.setPath('sessionData', process.env.FREE_CHAT_TEST_PROFILE);
const events = [], translations = [], guests = new Map(),moduleRecords=new Map();
registerTelegramModuleIPC({ipcMain,service:moduleService,recordFor:event=>event.senderFrame===event.sender.mainFrame?moduleRecords.get(event.sender.id):null,getPlatform:record=>record.platform,isClosing:()=>false});
const configurations = new Map(), incomingPolicies = new Map();
const nativeCommands = new Map();
const smartReplies=new Map(),scenePositions=[];
const nativeBusy = new Set(), nativeHeld = new Set(), nativeDeferred = new Map();
let failTranslation = false, translationDelay = 0;
// Test-only derived preload holds the asynchronous boundary before the rewritten guest clicks.
// The product preload contains no fixture channel or controllable delay.
const testPreload = path.join(process.env.FREE_CHAT_TEST_PROFILE, 'controlled-chat-preload.cjs');
fs.writeFileSync(testPreload, `
'use strict';
const {ipcRenderer:fixtureIpc}=require('electron');
Object.defineProperty(window,Symbol.for('free.rebuild.whatsapp.dom-arrival.v1'),{value:arrival=>{fixtureIpc.send('fixture:arrival-candidate',arrival);return true;},configurable:true});
let fixtureHold=false;const fixtureDeferred=[],fixtureTimeout=globalThis.setTimeout;
globalThis.setTimeout=(callback,ms,...args)=>{
  if(fixtureHold&&ms===0){fixtureDeferred.push(()=>callback(...args));fixtureIpc.send('fixture:commit-held');return -fixtureDeferred.length;}
  return fixtureTimeout(callback,ms,...args);
};
fixtureIpc.on('fixture:hold-commit',(_event,hold)=>{fixtureHold=hold;if(!hold)for(const callback of fixtureDeferred.splice(0))fixtureTimeout(callback,0);});
` + fs.readFileSync(path.resolve(__dirname, '../../src/chat-preload.cjs'), 'utf8'));
ipcMain.on('fixture:arrival-candidate',(event,payload)=>events.push({guest:event.sender.id,channel:'arrival-candidate',payload}));
ipcMain.on('fixture:commit-held', event => events.push({ guest: event.sender.id, channel: 'commit-held', payload: {} }));
for (const channel of ['ready', 'prepare-send', 'blocked-send', 'command-result', 'status', 'draft-invalidated', 'context', 'new-message']) ipcMain.on('free:chat:' + channel, (event, payload) => events.push({ guest: event.sender.id, channel, payload }));
ipcMain.handle('free:chat:commit-staged',(event,payload)=>{
  const id=event.sender.id,ready=events.findLast(value=>value.guest===id&&value.channel==='ready')?.payload;
  const draft=events.findLast(value=>value.guest===id&&value.channel==='prepare-send')?.payload;
  const context=events.findLast(value=>value.guest===id&&value.channel==='context')?.payload;
  if(event.senderFrame!==event.sender.mainFrame||!payload||Object.keys(payload).some(key=>!['pageToken','draftId','conversationKey'].includes(key))||payload.pageToken!==ready?.pageToken||payload.draftId!==draft?.draftId||draft.inputMode!=='auxiliary'||payload.conversationKey!==context?.conversationKey||!configurations.get(id)?.settings?.doubleInput)throw Error('Fixture staged commit is outside its current page/draft');
  events.push({guest:id,channel:'commit-staged',payload});return {ok:true};
});
ipcMain.on('free:chat:command-result', (event, payload) => nativeCommands.delete(event.sender.id + ':' + payload.commandId));
ipcMain.handle('free:chat:smart-reply',(event,payload)=>{
  events.push({guest:event.sender.id,channel:'smart-reply-request',payload});
  if(smartReplies.has(event.sender.id))throw new Error('Fixture smart reply already pending');
  return new Promise((resolve,reject)=>smartReplies.set(event.sender.id,{resolve,reject}));
});
ipcMain.handle('free:chat:scene-position',(event,payload)=>{scenePositions.push({guest:event.sender.id,...payload});return {ok:true};});
ipcMain.handle('free:chat:insert-text', async (event, payload) => {
  const command = nativeCommands.get(event.sender.id + ':' + payload?.commandId);
  const token = events.findLast(value => value.guest === event.sender.id && value.channel === 'ready')?.payload.pageToken;
  const context = events.findLast(value => value.guest === event.sender.id && value.channel === 'context')?.payload.conversationKey;
  if (event.senderFrame !== event.sender.mainFrame || !command || !['send', 'fill', 'stage', 'fill-draft','fill-smart-reply', 'cancel'].includes(command.action) || payload.pageToken !== token || payload.conversationKey !== context || command.action==='stage'&&command.writes===0&&payload.text!==command.text || nativeBusy.has(event.sender.id) || command.inFlight || command.writes >= 2 || typeof payload.text !== 'string' || payload.text.length > 12000) throw new Error('Fixture native edit is outside its active host command');
  command.inFlight = true; command.writes++;
  nativeBusy.add(event.sender.id);
  events.push({ guest: event.sender.id, channel: 'native-insert', payload: { commandId: payload.commandId, length: payload.text.length } });
  try {
    if (nativeHeld.has(event.sender.id)) {
      events.push({ guest: event.sender.id, channel: 'native-held', payload: { commandId: payload.commandId } });
      await new Promise(resolve => nativeDeferred.set(event.sender.id, resolve));
    }
    // Model a queued native edit that can complete after its host command was cancelled.
    await event.sender.insertText(payload.text);
    if (nativeCommands.get(event.sender.id + ':' + payload.commandId) !== command) throw new Error('Fixture native edit command expired while the edit was pending');
    return { ok: true };
  }
  finally { command.inFlight = false; nativeBusy.delete(event.sender.id); }
});
ipcMain.handle('free:chat:translate', async (event, payload) => {
  const id=event.sender.id;
  let policy=incomingPolicies.get(id);
  if(!policy) {
    const record={id,view:{webContents:event.sender},chatRevision:0,chatConfigRevision:0},views=new Map([[id,record]]),current=()=>configurations.get(id)||{};
    policy={record,payload:null};
    // A guest request is not an HTTP call: exercise the real cache/manual/history
    // policy before recording the fixture service invocation.
    policy.bridge=new ChatBridge({ipcMain:{on(){},handle(){}},views,getAccount:()=>({platform:current().platform,translation:current().translation}),getTranslation:(_account,peer)=>({...current().translation,...current().peerTranslations?.[peer]}),getSettings:()=>current().settings||{},getService:()=>({provider:current().serviceReady?'google':'none'}),getSelectedId:()=>id,translate:async input=>{
      const request=policy.payload;translations.push({guest:id,...request,translationLanguages:{from:input.from,to:input.to}});
      if(translationDelay)await new Promise(resolve=>setTimeout(resolve,translationDelay));
      if(failTranslation)throw new Error('Fixture service unavailable');
      return{text:'译文：'+request.text};
    }});
    incomingPolicies.set(id,policy);
  }
  const ready=events.findLast(value=>value.guest===id&&value.channel==='ready')?.payload;
  policy.record.pageToken=ready?.pageToken;policy.record.historyBoundary=ready?.historyBoundary;
  policy.record.context=events.findLast(value=>value.guest===id&&value.channel==='context')?.payload;
  policy.payload=payload;
  return policy.bridge.incoming(policy.record,payload);
});
global.chatFixture = {
  events, translations,scenePositions,platform:id=>configurations.get(id)?.platform,
  finishSmartReply(id,result,error){const current=smartReplies.get(id);if(!current)throw new Error('Fixture smart reply missing');smartReplies.delete(id);if(error)current.reject(new Error(error));else current.resolve(result);},
  failures(value) { failTranslation = value; }, delay(value) { translationDelay = value; },
  config(id, config) { configurations.set(id,config);const policy=incomingPolicies.get(id);if(policy){policy.record.chatRevision++;policy.record.chatConfigRevision++;}guests.get(id).webContents.send('free:chat:config', config); },
  holdCommit(id, hold) { guests.get(id).webContents.send('fixture:hold-commit', hold); },
  command(id, command) {
    if (command.action === 'cancel') for (const [key, active] of nativeCommands) if (key.startsWith(id + ':') && active.draftId === command.draftId && active.action !== 'cancel') nativeCommands.delete(key);
    nativeCommands.set(id + ':' + command.commandId,{ ...command, writes: 0, inFlight: false }); guests.get(id).webContents.send('free:chat:command', command);
  },
  holdNativeInsert(id, hold) { if (hold) nativeHeld.add(id); else { nativeHeld.delete(id); const resolve = nativeDeferred.get(id); nativeDeferred.delete(id); resolve?.(); } },
  async open(platform) {
    const win = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { preload: testPreload, nodeIntegration: false, contextIsolation: true, sandbox: true } });
    guests.set(win.webContents.id, win);
    moduleRecords.set(win.webContents.id,{id:win.webContents.id,platform,view:{webContents:win.webContents},navigationRevision:0});
    if(['telegram-k','telegram-z'].includes(platform))await win.loadURL(`https://web.telegram.org/${platform==='telegram-k'?'k':'a'}/?platform=${platform}`);
    else await win.loadFile(path.join(__dirname, platform==='whatsapp-modern'?'wa-current.html':'chat-page.html'), { query: { platform } });
    return win.webContents.id;
  }
};
app.whenReady().then(() => {
  session.defaultSession.registerPreloadScript({type:'frame',id:'fixture-native-tg-module',filePath:path.resolve(__dirname,'../../src/telegram-native-preload.cjs')});
  session.defaultSession.registerPreloadScript({type:'frame',id:'fixture-native-tg-context',filePath:path.resolve(__dirname,'../../src/telegram-context-preload.cjs')});
  session.defaultSession.protocol.handle('https',request=>{
    const url=new URL(request.url);
    if(url.origin!=='https://web.telegram.org')return new Response('Fixture blocks external access',{status:404});
    if(['/k/','/a/'].includes(url.pathname)&&['telegram-k','telegram-z'].includes(url.searchParams.get('platform'))){
      let html=fs.readFileSync(path.join(__dirname,'chat-page.html'),'utf8');
      if(url.pathname==='/a/')html=html.replace('<title>','<script type="module" src="/a/assets/index-NeLJdjHU.js"></script><link rel="modulepreload" href="/a/assets/InputText-uDC29-rO.js"><title>');
      return new Response(html,{headers:{'content-type':'text/html'}});
    }
    if(url.pathname==='/a/assets/index-NeLJdjHU.js')return new Response('export {};',{headers:{'content-type':'text/javascript'}});
    if(url.pathname==='/a/assets/InputText-uDC29-rO.js')return new Response(fs.readFileSync(path.join(__dirname,'telegram-context-native.mjs'),'utf8'),{headers:{'content-type':'text/javascript'}});
    return new Response('Fixture route not found',{status:404});
  });
  return global.chatFixture.open('whatsapp');
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit',()=>moduleService.close());
