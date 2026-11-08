'use strict';
// Production host, Bridge, renderer and preloads. Authored pages and a loopback
// service only; an empty output profile and protocol interception prevent login,
// actual platform delivery, and remote provider calls.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
let playwright;
try { playwright = require('playwright'); }
catch { playwright = require(process.env.FREE_PLAYWRIGHT_PATH || 'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'); }
const root = path.resolve(__dirname, '..');
const base = path.resolve(process.env.FREE_AUXILIARY_TEST_OUTPUT || path.join(root, 'output/auxiliary-input'));
fs.mkdirSync(base, { recursive: true });
const output = fs.mkdtempSync(path.join(base, 'run-'));
const profile = path.join(output, 'profile');
const selectionOnly = process.env.FREE_AUXILIARY_SELECTION_ONLY === '1';
const platformNames = selectionOnly ? ['whatsapp'] : ['whatsapp', 'whatsapp-pure', 'telegram-k', 'telegram-z'];
const makeFixture = require('./fixtures/native-staged-send.cjs');
const documents = Object.fromEntries(platformNames.map(platform => {
  let html = makeFixture(platform);
  const baseLayout = '*{box-sizing:border-box}body{margin:0;display:flex;height:100vh;overflow:hidden;font:16px sans-serif}#pane-side,[data-auxiliary-fixture-sidebar]{order:-1;flex:0 0 140px;min-width:140px;overflow:auto;background:#edf1ef;padding:10px}#main,section[data-peer-id],section[data-chat-id]{position:relative;display:flex;flex-direction:column;flex:1;min-width:0;height:100vh;padding:0;overflow:hidden}#main>header,section[data-peer-id]>.chat-info,section[data-chat-id]>.MiddleHeader{flex:0 0 auto;padding:10px}#messages{flex:1;min-height:0;overflow:auto}footer,.chat-input,.middle-column-footer{gap:8px;margin:0;padding:8px}footer,.chat-input{flex:0 0 auto}footer>[contenteditable],.chat-input>[contenteditable],.middle-column-footer>[contenteditable]{flex:1;min-width:0}.chat-input>button{flex:0 0 auto}';
  html = html.replace('</head>', '<style>' + baseLayout + '</style></head>');
  if (platform.startsWith('telegram')) html = html.replace('</body>', '<aside data-auxiliary-fixture-sidebar>Public contact list</aside></body>');
  if (platform === 'telegram-z') {
    html = html.replace('<title>', '<script type="module" src="/a/assets/index-NeLJdjHU.js"></script><link rel="modulepreload" href="/a/assets/InputText-uDC29-rO.js"><title>');
    // Model the deployed layout contract: the footer is absolute, while the
    // MessageList parent lays out its children vertically. DOM order alone
    // cannot prove the auxiliary bar is below the native composer.
    html = html.replace('</head>', '<style>.messages-layout{display:flex;flex-direction:column;flex:1;min-height:0}.MessageList{flex:1;min-height:0;overflow:auto}.middle-column-footer{position:absolute;bottom:0;left:0;right:0}</style></head>');
  }
  return [platform, html];
}));
const sourceFiles = ['src/main.cjs', 'src/core.cjs', 'src/chat-bridge.cjs', 'src/chat-preload.cjs', 'src/telegram-context-preload.cjs', 'src/renderer/app.js', 'tests/auxiliary-input.cjs', 'tests/fixtures/native-staged-send.cjs', 'tests/fixtures/wa-current.html', 'tests/fixtures/chat-page.html', 'tests/fixtures/telegram-context-native.mjs', 'package.json', 'runtime/electron.exe'];
const hashes = () => Object.fromEntries(sourceFiles.map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')]));
const report = { passed: false, scope: 'Production auxiliary Enter → loopback translation → native stage → second Enter on local authored WA/TG fixtures; fixed chat layouts and resize/toggle geometry', output, profile, version: require('../package.json').version, sourcesBefore: hashes(), checks: [], cases: [], geometry: [], requests: [], pageErrors: [], realDataTouched: false, realAccountsUsed: false, externalMessagesSent: false };
let app, desktop, activeGuest, server, sequence = 0;
const held = new Map();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(read, label, timeout = 15000) {
  for (const end = Date.now() + timeout; Date.now() < end;) {
    const value = await read();
    if (value) return value;
    await wait(30);
  }
  throw Error(label + ' timed out');
}
function pass(label) { report.checks.push(label); console.log('PASS ' + label); }
function cleanEnv() {
  const env = {};
  for (const key of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'COMSPEC', 'PATHEXT', 'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER', 'NUMBER_OF_PROCESSORS', 'OS', 'USERNAME', 'USERDOMAIN', 'HOMEDRIVE', 'HOMEPATH']) if (process.env[key] !== undefined) env[key] = process.env[key];
  const windows = env.SystemRoot || env.WINDIR || 'C:/Windows';
  env.PATH = [path.join(windows, 'System32'), windows].join(path.delimiter);
  env.FREE_REBUILD_DATA_DIR = profile;
  return env;
}
const state = () => desktop.evaluate(() => free.invoke('getState'));
const events = source => desktop.evaluate(source => __auxiliaryEvents.filter(event => event.original === source), source);
async function finalEvent(source, stage) { return until(async () => (await events(source)).findLast(event => event.stage === stage), stage + ': ' + source); }
function release(source) { const respond = held.get(source); assert.ok(respond, 'A held loopback request exists'); held.delete(source); respond(); }
async function snapshot(guest) {
  return guest.evaluate(() => ({ ...nativeStageFixture.snapshot(), auxiliary: document.querySelector('[data-free-draft-controls] textarea')?.value, hint: document.querySelector('[data-free-draft-controls] small')?.textContent, beforeInputs: window.__auxiliaryBeforeInputs || [], sceneControls: document.querySelectorAll('[data-free-scene-select],[data-free-draft-controls] select').length, legacyScene: localStorage.getItem('hg-last-scene') }));
}
async function setNative(guest, html) {
  await guest.locator('[contenteditable="true"]').first().evaluate((element, html) => {
    element.innerHTML = html;
    element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' }));
  }, html);
  return (await snapshot(guest)).draft;
}
async function start(guest, source) {
  const auxiliary = guest.getByRole('textbox', { name: '原文辅助输入', exact: true });
  await auxiliary.fill(source);
  const before = report.requests.length;
  await auxiliary.press('Enter');
  await finalEvent(source, 'translating');
  await until(() => report.requests.length === before + 1, 'one loopback translation request');
  return auxiliary;
}
async function assertNoModal() {
  assert.equal(await desktop.getByTestId('chat-confirm-dialog').count(), 0);
  assert.equal(await desktop.locator('#modal').evaluate(element => element.open), false);
}
async function cancelReady(source) {
  const ready = await finalEvent(source, 'ready');
  await desktop.evaluate(requestId => free.invoke('confirmChatSend', { requestId, action: 'cancel' }), ready.requestId);
  await finalEvent(source, 'cancelled');
}
async function geometrySnapshot(guest, platform) {
  return guest.evaluate(platform => {
    const rectangle = element => {
      if (!element) return null;
      const value = element.getBoundingClientRect();
      return { top: value.top, bottom: value.bottom, left: value.left, right: value.right, width: value.width, height: value.height };
    };
    const bar = document.querySelector('[data-free-draft-controls]');
    const textarea = bar?.querySelector('textarea');
    const native = document.querySelector('[contenteditable]');
    const footer = native.closest('footer,.chat-input,.middle-column-footer');
    const controls = platform === 'telegram-k' ? [native, footer.querySelector('button')] : [footer];
    const bottom = Math.max(...controls.map(element => element.getBoundingClientRect().bottom));
    const rect = rectangle(bar), sidebar = rectangle(document.querySelector('#pane-side,[data-auxiliary-fixture-sidebar]'));
    const barStyle = bar && getComputedStyle(bar), inputStyle = textarea && getComputedStyle(textarea);
    return { bar: rect, textarea: rectangle(textarea), availableWidth: bar ? bar.clientWidth - parseFloat(barStyle.paddingLeft) - parseFloat(barStyle.paddingRight) : 0, placeholder: textarea?.placeholder, inputStyle: inputStyle && { minHeight: inputStyle.minHeight, maxHeight: inputStyle.maxHeight, resize: inputStyle.resize, border: inputStyle.borderTopWidth + ' ' + inputStyle.borderTopStyle + ' ' + inputStyle.borderTopColor, radius: inputStyle.borderRadius, padding: inputStyle.padding, background: inputStyle.backgroundColor }, nativeBottom: bottom, sidebar, viewport: { width: innerWidth, height: innerHeight }, footerBottomStyle: getComputedStyle(footer).bottom, marker: document.documentElement.getAttribute('data-free-double-input'), heightVariable: document.documentElement.style.getPropertyValue('--free-double-input-height'), footerVariable: document.documentElement.style.getPropertyValue('--free-double-input-footer-bottom'), sameNative: window.__auxiliaryNativeNode === native, shown: !!bar && !bar.hidden && getComputedStyle(bar).display !== 'none', fits: !!rect && rect.height > 0 && rect.top >= bottom - 1 && rect.bottom <= innerHeight + 1 && (!sidebar || rect.left >= sidebar.right - 1) && rect.right <= innerWidth + 1 };
  }, platform);
}
async function layoutCases(guest, platform) {
  const entry = { platform, layouts: [] };
  report.geometry.push(entry);
  await guest.evaluate(() => { window.__auxiliaryNativeNode = document.querySelector('[contenteditable]'); });
  const baseline = await setNative(guest, 'Public native toggle draft');
  await desktop.evaluate(() => free.invoke('saveSettings', { doubleInput: false }));
  await until(() => guest.locator('[data-free-draft-controls]').count().then(count => count === 0), 'auxiliary off removes the bar');
  entry.disabledBefore = await geometrySnapshot(guest, platform);
  assert.equal(entry.disabledBefore.marker, null);
  assert.equal(entry.disabledBefore.heightVariable, '');
  assert.equal(entry.disabledBefore.footerVariable, '');
  await desktop.evaluate(() => free.invoke('saveSettings', { doubleInput: true }));
  await until(() => guest.getByRole('textbox', { name: '原文辅助输入', exact: true }).isEnabled(), 'auxiliary reenabled');
  for (const mode of platform === 'telegram-k' ? ['row', 'column'] : ['native-layout']) {
    if (platform === 'telegram-k') await guest.evaluate(mode => { document.querySelector('.chat-input').style.flexDirection = mode; }, mode);
    for (const [name, width, height] of [['wide', 1280, 900], ['narrow', 880, 700]]) {
      const previousSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
      const previousViewport = (await geometrySnapshot(guest, platform)).viewport;
      await app.evaluate(({ BrowserWindow }, { width, height }) => { BrowserWindow.getAllWindows()[0].setSize(width, height); }, { width, height });
      if (previousSize[0] !== width || previousSize[1] !== height) await until(async () => { const value = (await geometrySnapshot(guest, platform)).viewport; return value.width !== previousViewport.width || value.height !== previousViewport.height; }, 'guest observes the native window resize');
      const initial = await until(async () => { const value = await geometrySnapshot(guest, platform); return value.fits && value.sameNative ? value : null; }, platform + ' ' + mode + ' ' + name + ' below native and inside viewport');
      assert.ok(initial.textarea.height >= 80, 'The original text entry remains clearly visible');
      assert.ok(Math.abs(initial.textarea.width - initial.availableWidth) <= 1, 'A single textarea covers the full available chat width');
      assert.equal(initial.placeholder, '在此输入原文，按 Enter 翻译，再次 Enter 发送');
      assert.deepEqual(initial.inputStyle, { minHeight: '80px', maxHeight: '180px', resize: 'vertical', border: '1px solid rgb(147, 172, 165)', radius: '6px', padding: '8px', background: 'rgb(255, 255, 255)' });
      await guest.getByRole('textbox', { name: '原文辅助输入', exact: true }).evaluate(element => { element.style.height = '140px'; });
      const expanded = await until(async () => { const value = await geometrySnapshot(guest, platform); return value.fits && value.bar.height > initial.bar.height + 20 && Math.abs(parseFloat(value.heightVariable) - value.bar.height) <= 1 ? value : null; }, 'expanded auxiliary updates layout without overlap');
      assert.equal(expanded.sameNative, true, 'Layout cannot replace or move the native editor');
      entry.layouts.push({ mode, size: name, initial, expanded });
      await guest.getByRole('textbox', { name: '原文辅助输入', exact: true }).evaluate(element => { element.style.height = '80px'; });
      await until(async () => { const value = await geometrySnapshot(guest, platform); return value.fits && value.bar.height < expanded.bar.height - 20; }, 'auxiliary shrink restores space');
    }
  }
  if (platform === 'telegram-k') await guest.evaluate(() => { document.querySelector('.chat-input').style.flexDirection = 'row'; });
  await desktop.evaluate(() => free.invoke('saveSettings', { doubleInput: false }));
  await until(() => guest.locator('[data-free-draft-controls]').count().then(count => count === 0), 'toggle off removes the bar');
  entry.disabledAfter = await geometrySnapshot(guest, platform);
  assert.equal(entry.disabledAfter.marker, null);
  assert.equal(entry.disabledAfter.heightVariable, '');
  assert.equal(entry.disabledAfter.footerVariable, '');
  assert.equal(entry.disabledAfter.footerBottomStyle, entry.disabledBefore.footerBottomStyle, 'Disabling restores the original native footer offset');
  assert.equal(entry.disabledAfter.sameNative, true);
  assert.equal((await snapshot(guest)).draft, baseline, 'Toggling preserves native draft');
  await desktop.evaluate(() => free.invoke('saveSettings', { doubleInput: true }));
  await until(async () => (await geometrySnapshot(guest, platform)).fits, 'reenabling remounts below native');
  await guest.evaluate(() => { window.__auxiliaryDetachedBar = document.querySelector('[data-free-draft-controls]'); __auxiliaryDetachedBar.remove(); });
  await until(() => guest.evaluate(() => window.__auxiliaryDetachedBar.isConnected), 'a removed auxiliary node remounts without native changes');
  // Reattachment precedes ResizeObserver delivery. Assert the settled reserve,
  // rather than capturing the previous detached node's zero-height callback.
  entry.remounted = await until(async () => {
    const value = await geometrySnapshot(guest, platform);
    return value.fits && value.sameNative && Math.abs(parseFloat(value.heightVariable) - value.bar.height) <= 1 ? value : null;
  }, 'remounted auxiliary and native footer settle after ResizeObserver');
  assert.equal(entry.remounted.fits, true);
  assert.equal(entry.remounted.sameNative, true);
  assert.equal((await snapshot(guest)).draft, baseline);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 900));
  await until(async () => (await geometrySnapshot(guest, platform)).fits, 'wide geometry restored');
  pass(platform + ': below native, clear of sidebar, resize/height/toggle/remount preserve native layout');
}
async function nativeSelectionCases(guest, platform) {
  const cases = [
    ['inside-object-boundary', '<p><img alt="Public object" width="1" height="1"><span>Public unchanged native draft</span></p>', false],
    ['inside-readonly-boundary', '<p><span contenteditable="false">Public object</span><span>Public unchanged native draft</span></p>', false],
    ['paragraph-caret', '<p dir="auto"><br></p>', true],
    ['text-edge-range', '<p dir="auto"><span data-lexical-text="true">Public unchanged native draft</span></p>', true],
    ['partial-text-range', '<p dir="auto"><span>Public unchanged native draft</span></p>', false],
    ['text-caret', '<p dir="auto"><span>Public unchanged native draft</span></p>', false],
    ['whitespace-caret', '<p> <br></p>', false],
    ['image-caret', '<p><img alt="Public object" width="1" height="1"></p>', false],
    ['two-paragraph-caret', '<p><br></p><p><br></p>', false],
    ['two-break-caret', '<p><br><br></p>', false],
    ['empty-span-caret', '<p><span></span><br></p>', false],
    ['non-lexical-caret', '<p><br></p>', false],
    ['user-pointer', '<p><br></p>', false],
    ['user-navigation', '<p><br></p>', false],
    ['user-tab-return', '<p><br></p>', false],
    ['user-native-input', '<p><br></p>', false],
    ['user-auxiliary-input', '<p><br></p>', false],
    ['focus-away', '<p><br></p>', false],
    ['peer-change', '<p><br></p>', false]
  ];
  for (const [name, html, allowed] of cases) {
    await guest.locator('[contenteditable="true"]').evaluate((element,name)=>element.setAttribute('data-lexical-editor',name==='non-lexical-caret'?'false':'true'),name);
    await setNative(guest, html);
    const source = '公开双框 ' + platform + ' normalized-selection ' + name + ' ' + ++sequence;
    const entry = { platform, name, allowed, source, before: await snapshot(guest), beforeHTML: await guest.locator('[contenteditable="true"]').innerHTML() };
    report.cases.push(entry);
    await app.evaluate(({ webContents }, name) => {
      const wc = webContents.getAllWebContents().find(value => value.getURL().startsWith('https://web.whatsapp.com/'));
      if (!wc || globalThis.__auxiliarySelectionHook) throw Error('Expected one unwrapped owned fixture guest');
      const original = wc.insertText;
      const hook = { wc, original, calls: [], held: ['user-pointer','user-navigation','user-tab-return','user-native-input','user-auxiliary-input','focus-away','peer-change'].includes(name) };
      wc.insertText = async function (text) {
        const details = await wc.executeJavaScript(`(${function (name) {
          const editor = document.querySelector('[contenteditable]'), selection = getSelection(), old = selection.getRangeAt(0).cloneRange();
          const before = editor.innerText, range = document.createRange();
          if(name==='inside-object-boundary'||name==='inside-readonly-boundary'){const paragraph=editor.firstElementChild,text=paragraph.lastElementChild.firstChild;range.setStart(name==='inside-object-boundary'?paragraph.firstElementChild:paragraph.firstElementChild.firstChild,0);range.setEnd(text,text.length);}
          else if(name==='image-caret'){range.setStart(editor.firstElementChild.firstElementChild,0);range.collapse(true);}
          else if (['text-edge-range','partial-text-range','text-caret'].includes(name)) { const text = editor.firstElementChild.firstElementChild.firstChild; range.setStart(text, name === 'text-caret' ? text.length : name === 'partial-text-range' ? 1 : 0); range.setEnd(text, text.length); }
          else { range.setStart(editor.firstElementChild, 0); range.collapse(true); }
          selection.removeAllRanges(); selection.addRange(range);
          return { before, after: editor.innerText, sameEditor: editor === document.querySelector('[contenteditable]'), focused: document.activeElement === editor, oldRange: { start: old.startContainer.nodeName, startOffset: old.startOffset, end: old.endContainer.nodeName, endOffset: old.endOffset, selectedText: old.toString() }, newRange: { start: range.startContainer.nodeName, startOffset: range.startOffset, end: range.endContainer.nodeName, endOffset: range.endOffset, selectedText: range.toString() }, exactRange: range.compareBoundaryPoints(0, old) === 0 && range.compareBoundaryPoints(2, old) === 0 };
        }.toString()})(${JSON.stringify(name)})`);
        hook.calls.push(details);
        if(hook.held)await new Promise(resolve=>{hook.release=resolve;});
        try { return await original.call(wc, text); } finally { details.settled=true; }
      };
      globalThis.__auxiliarySelectionHook = hook;
    }, name);
    try {
      await start(guest, source);
      const held = ['user-pointer','user-navigation','user-tab-return','user-native-input','user-auxiliary-input','focus-away','peer-change'].includes(name);
      if(held){
        await until(()=>app.evaluate(()=>typeof globalThis.__auxiliarySelectionHook.release==='function'),'native insert held after selecting');
        if(name==='user-pointer')await guest.locator('[contenteditable="true"]').click();
        if(name==='user-navigation')await guest.locator('[contenteditable="true"]').press('ArrowLeft');
        if(name==='user-tab-return'){await guest.locator('[contenteditable="true"]').press('Tab');await guest.locator('[contenteditable="true"]').focus();}
        if(name==='user-native-input')await guest.locator('[contenteditable="true"]').fill('Public newer native draft');
        if(name==='user-auxiliary-input')await guest.getByRole('textbox',{name:'原文辅助输入',exact:true}).fill('公开更新原文');
        if(name==='focus-away')await guest.getByRole('textbox',{name:'原文辅助输入',exact:true}).focus();
        if(name==='peer-change')await guest.evaluate(()=>fixture.identity('90002','lid'));
        await app.evaluate(()=>globalThis.__auxiliarySelectionHook.release());
      }
      await until(()=>app.evaluate(()=>globalThis.__auxiliarySelectionHook.calls[0]?.settled),'real native insert has settled');
      entry.terminal = await until(async () => (await events(source)).findLast(value => ['ready', 'cancelled', 'error'].includes(value.stage)), 'selection normalization terminal event');
      entry.calls = await app.evaluate(() => globalThis.__auxiliarySelectionHook.calls);
      if(!allowed&&name!=='peer-change')await until(async()=>!/正在翻译|正在填入/.test((await snapshot(guest)).hint||''),'blocked stage feedback settled');
      if(name==='peer-change')await until(async()=>(await snapshot(guest)).auxiliary==='','new peer clears the old auxiliary source');
      entry.after = await snapshot(guest);
      entry.afterHTML = await guest.locator('[contenteditable="true"]').innerHTML();
      entry.status = await desktop.evaluate(() => currentView.chatStatus);
      assert.equal(entry.calls.length, 1);
      assert.equal(entry.calls[0].sameEditor, true);
      assert.equal(entry.calls[0].focused, true);
      assert.equal(entry.calls[0].exactRange, false);
      assert.equal(entry.calls[0].before, entry.calls[0].after, 'Only the native selection representation changes');
      if(allowed){
        assert.equal(entry.calls[0].oldRange.selectedText, entry.calls[0].newRange.selectedText);
        assert.equal(entry.terminal.stage, 'ready', 'Equivalent editor selection must allow the already approved stage');
        assert.equal(entry.after.draft, entry.terminal.text);
      }else{
        assert.notEqual(entry.terminal.stage,'ready','Partial selection, unverified empty content or user/context changes must block the machine edit');
        assert.equal(entry.after.draft,name==='user-native-input'?'Public newer native draft':entry.before.draft);
        if(name!=='user-native-input')assert.equal(entry.afterHTML,entry.beforeHTML,'Blocked native input cannot change even invisible draft objects');
      }
      assert.equal(entry.after.auxiliary,name==='user-auxiliary-input'?'公开更新原文':name==='peer-change'?'':source);
      assert.deepEqual(entry.after.sent, []);
      await guest.screenshot({ path: path.join(output, name + '.png') });
      pass(platform + ': ' + name + (allowed?' equivalent selection permits full replacement':' blocks the delayed native replacement'));
    } finally {
      await app.evaluate(() => { const hook = globalThis.__auxiliarySelectionHook; hook.wc.insertText = hook.original; delete globalThis.__auxiliarySelectionHook; });
    }
    if(allowed){
      await cancelReady(source);
      entry.afterCancel=await snapshot(guest);
      entry.cancelDOM=await guest.locator('[contenteditable="true"]').evaluate(element=>({html:element.innerHTML,text:element.textContent,empty:element.childNodes.length===0||element.childNodes.length===1&&element.firstElementChild?.tagName==='P'&&(element.firstElementChild.children.length===0||element.firstElementChild.childNodes.length===1&&element.firstElementChild.firstElementChild?.tagName==='BR')&&element.textContent===''}));
      if(name==='paragraph-caret'){assert.equal(entry.cancelDOM.empty,true,'Cancelling an empty placeholder cannot insert literal newline paragraphs');assert.equal(entry.cancelDOM.text,'');}
      else assert.equal(entry.afterCancel.draft,entry.before.draft);
      assert.equal(entry.afterCancel.auxiliary,source);
      assert.deepEqual(entry.afterCancel.sent,[]);
    }
  }
}
async function platformCases(platform) {
  const before = new Set(app.context().pages());
  const url = platform.startsWith('whatsapp') ? 'https://web.whatsapp.com/?platform=' + platform : 'https://web.telegram.org/' + (platform === 'telegram-k' ? 'k/' : 'a/') + '?platform=' + platform;
  await desktop.evaluate(({ platform, url }) => free.invoke('saveAccount', { platform, url, name: 'Public auxiliary ' + platform, translation: { incoming: false, outgoing: true, to: 'zh', outgoingTo: 'en', group: false, prohibitChinese: true } }), { platform, url });
  const accountId = (await state()).selectedId;
  await desktop.getByTestId('nav-workspace').click();
  const guest = await until(() => app.context().pages().find(page => !before.has(page) && page !== desktop && !page.isClosed()), 'new fixture guest');
  activeGuest = guest;
  guest.on('pageerror', error => report.pageErrors.push(platform + ': ' + error.message));
  await guest.waitForFunction(() => !!window.nativeStageFixture);
  await until(() => desktop.evaluate(platform => currentView.chatStatus?.adapter === platform && currentView.chatStatus?.canCompose && currentView.conversationKey, platform), 'identified current native peer');
  await app.evaluate(({ BrowserWindow }) => { const win = BrowserWindow.getAllWindows()[0]; win.show(); win.focus(); for (const view of win.contentView.children) view.webContents?.focus(); });
  await guest.evaluate(() => {
    fixture.lexicalBeforeInput?.(true);
    localStorage.setItem('hg-last-scene', location.search.includes('pure') || location.pathname.startsWith('/a/') ? '😡 愤怒' : '😄 幽默');
    window.__auxiliaryBeforeInputs = [];
    document.querySelector('[contenteditable]').addEventListener('beforeinput', event => {
      __auxiliaryBeforeInputs.push({ trusted: event.isTrusted, inputType: event.inputType, data: event.data, defaultPrevented: event.defaultPrevented });
    });
  });
  const auxiliary = guest.getByRole('textbox', { name: '原文辅助输入', exact: true });
  await until(() => auxiliary.isEnabled(), 'enabled auxiliary');
  if (selectionOnly) { await nativeSelectionCases(guest, platform); return; }
  await layoutCases(guest, platform);
  const shapes = [
    ['empty-div', ''],
    ['empty-paragraph', '<p dir="auto"><br></p>'],
    ['empty-span-paragraph', '<p dir="auto"><span data-lexical-text="true"></span><br></p>'],
    ['existing-native-draft', '<p dir="auto"><span data-lexical-text="true">Public existing native draft</span></p>']
  ];
  for (const [name, html] of shapes) {
    await setNative(guest, html);
    const source = '公开双框 ' + platform + ' ' + name + ' ' + ++sequence;
    const entry = { platform, name, source, before: await snapshot(guest) };
    report.cases.push(entry);
    await start(guest, source);
    const ready = await finalEvent(source, 'ready');
    entry.afterStage = await snapshot(guest);
    assert.equal(ready.inputMode, 'auxiliary');
    assert.equal(ready.automatic, false);
    assert.equal(entry.afterStage.draft, ready.text);
    assert.equal(entry.afterStage.auxiliary, source);
    assert.equal(entry.afterStage.sceneControls, 0);
    assert.equal(entry.afterStage.legacyScene, entry.before.legacyScene, 'Removed controls do not delete saved data');
    assert.deepEqual(entry.afterStage.sent, entry.before.sent, 'First Enter never sends');
    assert.match(entry.afterStage.hint, /译文已填入/);
    assert.ok(entry.afterStage.beforeInputs.some(input => input.trusted && input.inputType === 'insertText' && input.data === ready.text), 'Actual native insertText must reach trusted beforeinput');
    assert.equal(report.requests.filter(request => request.source === source).length, 1);
    await assertNoModal();
    await auxiliary.press('Enter');
    await until(async () => (await snapshot(guest)).sent.length === entry.before.sent.length + 1, 'one second Enter fixture submission');
    entry.afterSend = await snapshot(guest);
    assert.equal(entry.afterSend.sent.at(-1), ready.text);
    assert.equal(entry.afterSend.auxiliary, '');
    assert.equal(entry.afterSend.draft, '');
    assert.equal(report.requests.filter(request => request.source === source).length, 1, 'Second Enter cannot translate again');
    pass(platform + ': ' + name + ' first Enter stages, second Enter submits once');
  }
  for (const failure of ['provider-failure', 'native-stage-refused']) {
    const baseline = await setNative(guest, 'Public native failure baseline');
    const source = '公开双框 ' + platform + ' ' + failure + ' ' + ++sequence;
    const entry = { platform, name: failure, source, before: await snapshot(guest) };
    report.cases.push(entry);
    if (failure === 'native-stage-refused') await guest.locator('[contenteditable]').first().evaluate(element => element.addEventListener('beforeinput', event => { if (event.isTrusted && event.inputType === 'insertText') event.preventDefault(); }, { once: true }));
    await start(guest, source);
    // A refused guest stage invalidates its draft before its command result
    // reaches prepare(), so this path explicitly terminates as cancelled.
    // Provider errors terminate as error and are surfaced by the host toast.
    entry.error = await finalEvent(source, failure === 'provider-failure' ? 'error' : 'cancelled');
    if (failure === 'provider-failure') await until(() => desktop.locator('#toast').isVisible(), 'visible host error');
    await until(async () => /翻译未完成|失败|未写入|未接受|重试/.test((await snapshot(guest)).hint || ''), 'visible auxiliary failure hint');
    entry.after = await snapshot(guest);
    if (failure === 'provider-failure') {
      entry.toast = await desktop.locator('#toast').innerText();
      assert.equal(entry.toast, entry.error.error);
    } else {
      assert.match(entry.error.error, /翻译填入未完成/);
      assert.match(entry.after.hint, /输入框未接受译文/);
      entry.status = await until(() => desktop.evaluate(hint => currentView.chatStatus?.reason === hint ? currentView.chatStatus : null, entry.after.hint), 'host observes the guest stage refusal');
      assert.equal(entry.status.reason, entry.after.hint);
    }
    assert.equal(entry.after.draft, baseline);
    assert.equal(entry.after.auxiliary, source);
    assert.deepEqual(entry.after.sent, entry.before.sent);
    assert.equal((await events(source)).some(event => event.stage === 'ready'), false);
    await assertNoModal();
    pass(platform + ': ' + failure + ' preserves both drafts and shows failure');
  }
  {
    const baseline = await setNative(guest, 'Public cancellation baseline');
    const source = '公开双框 ' + platform + ' held-provider ' + ++sequence;
    const entry = { platform, name: 'source-edited-during-translation', source, before: await snapshot(guest) };
    report.cases.push(entry);
    await start(guest, source);
    await until(() => held.has(source), 'held local provider');
    await until(async () => /正在翻译|翻译中/.test((await snapshot(guest)).hint || ''), 'visible translating hint');
    entry.translating = await snapshot(guest);
    await auxiliary.fill('公开更新原文 ' + platform);
    await finalEvent(source, 'cancelled');
    release(source);
    await wait(120);
    entry.after = await snapshot(guest);
    assert.equal(entry.after.draft, baseline);
    assert.equal(entry.after.auxiliary, '公开更新原文 ' + platform);
    assert.deepEqual(entry.after.sent, entry.before.sent);
    assert.equal((await events(source)).some(event => event.stage === 'ready'), false);
    assert.doesNotMatch(entry.after.hint, /正在翻译|翻译中|正在提交/);
    pass(platform + ': editing source cancels late translation without writing or sending');
  }
  {
    const baseline = await setNative(guest, 'Public ready cancellation baseline');
    const source = '公开双框 ' + platform + ' ready-cancel ' + ++sequence;
    const entry = { platform, name: 'cancel-ready-stage', source, before: await snapshot(guest) };
    report.cases.push(entry);
    await start(guest, source);
    await cancelReady(source);
    await until(async () => !/译文已填入|正在翻译|翻译中|正在提交|正在填入/.test((await snapshot(guest)).hint || ''), 'cancelled stage feedback settles before the final screenshot');
    entry.after = await snapshot(guest);
    assert.equal(entry.after.draft, baseline);
    assert.equal(entry.after.auxiliary, source);
    assert.deepEqual(entry.after.sent, entry.before.sent);
    pass(platform + ': cancelling ready stage restores native draft and keeps auxiliary source');
  }
  {
    const beforeAPI=report.requests.length,beforeSent=(await snapshot(guest)).sent.length;
    await desktop.evaluate(id=>free.invoke('saveAccount',{id,translation:{incoming:false,outgoing:false,prohibitChinese:true}}),accountId);
    await until(()=>auxiliary.isDisabled(),'translation off disables only the translation auxiliary editor');
    const native=guest.locator('[contenteditable="true"]').first();
    for(const trigger of ['enter','button']){
      await native.fill('独立禁止中文 public auxiliary-off guard');
      if(trigger==='enter')await native.press('Enter');else await guest.locator('footer button,.chat-input button,.middle-column-footer button').first().click();
      await until(async()=>/含汉字/.test((await desktop.evaluate(()=>currentView.chatStatus?.reason))||'')||await desktop.getByText(/文本含汉字，已阻止发送/).count()>0,'independent Chinese block feedback');
      const current=await snapshot(guest);assert.equal(current.draft,'独立禁止中文 public auxiliary-off guard');assert.equal(current.sent.length,beforeSent);assert.equal(report.requests.length,beforeAPI);
    }
    await native.fill('Public non-Han direct send');await native.press('Enter');
    await until(async()=>(await snapshot(guest)).sent.length===beforeSent+1,'non-Han native send remains available with auxiliary translation off');
    assert.equal((await snapshot(guest)).sent.at(-1),'Public non-Han direct send');assert.equal(report.requests.length,beforeAPI);
    await desktop.evaluate(id=>free.invoke('saveAccount',{id,translation:{incoming:false,outgoing:true,prohibitChinese:true}}),accountId);
    await until(()=>auxiliary.isEnabled(),'restore the authored outgoing fixture setting');
    pass(platform+': translation off disables auxiliary translation while independent Han protection preserves native drafts with zero API; non-Han native send stays available');
  }
  await guest.screenshot({ path: path.join(output, platform + '.png') });
  await desktop.evaluate(id => free.invoke('suspendAccount', { id }), accountId);
}
(async () => {
  try {
    server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', chunk => { raw += chunk; if (raw.length > 256000) req.destroy(); });
      req.on('end', () => {
        try {
          assert.equal(req.url, '/v1/chat/completions');
          const body = JSON.parse(raw), source = body.messages.at(-1).content;
          assert.ok(source.startsWith('公开双框 '));
          assert.equal(body.messages.some(message => /幽默|愤怒/.test(message.content)), false, 'Legacy page emotion must not change the provider prompt');
          const request = { source, path: req.url, index: report.requests.length + 1, responseAttempted: false };
          report.requests.push(request);
          const respond = () => {
            request.responseAttempted = true;
            if (res.destroyed) return;
            res.setHeader('Content-Type', 'application/json');
            if (source.includes('provider-failure')) { res.writeHead(503); res.end('{"error":{"message":"Public local fixture unavailable"}}'); }
            else res.end(JSON.stringify({ choices: [{ message: { content: 'Public auxiliary translation ' + request.index } }] }));
          };
          if (source.includes('held-provider')) held.set(source, respond); else respond();
        } catch (error) { report.pageErrors.push('Loopback fixture: ' + error.message); res.writeHead(400); res.end('{}'); }
      });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    app = await playwright._electron.launch({ executablePath: path.join(root, 'runtime/electron.exe'), cwd: root, env: cleanEnv(), args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'], timeout: 30000 });
    report.process = await app.evaluate(({ app }) => ({ pid: process.pid, ppid: process.ppid, profile: process.env.FREE_REBUILD_DATA_DIR, userData: app.getPath('userData') }));
    assert.equal(report.process.profile, profile);
    assert.equal(path.resolve(report.process.userData), path.join(profile, 'browser'));
    await app.evaluate(({ app, session }, { documents, module }) => {
      const install = ses => ses.protocol.handle('https', request => {
        const url = new URL(request.url), tg = url.origin === 'https://web.telegram.org';
        if (tg && url.pathname === '/a/assets/index-NeLJdjHU.js') return new Response('export{};', { headers: { 'content-type': 'application/javascript' } });
        if (tg && url.pathname === '/a/assets/InputText-uDC29-rO.js') return new Response(module, { headers: { 'content-type': 'application/javascript' } });
        const platform = url.searchParams.get('platform');
        if (url.origin === 'https://web.whatsapp.com' && ['whatsapp', 'whatsapp-pure'].includes(platform) || tg && ['telegram-k', 'telegram-z'].includes(platform)) return new Response(documents[platform], { headers: { 'content-type': 'text/html;charset=utf-8' } });
        return new Response('External request blocked by local fixture', { status: 403 });
      });
      install(session.defaultSession); app.on('session-created', install);
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (url, options) => { if (new URL(String(url)).hostname !== '127.0.0.1') throw Error('Non-loopback provider rejected by fixture'); return originalFetch(url, options); };
    }, { documents, module: fs.readFileSync(path.join(__dirname, 'fixtures/telegram-context-native.mjs'), 'utf8') });
    desktop = await app.firstWindow();
    desktop.on('pageerror', error => report.pageErrors.push(error.message));
    await desktop.getByTestId('platform-demo').waitFor();
    assert.equal((await state()).accounts.length, 0);
    assert.equal(path.resolve((await state()).runtime.dataDir), profile);
    await desktop.evaluate(() => { window.__auxiliaryEvents = []; free.onChat(value => __auxiliaryEvents.push(value)); });
    await desktop.evaluate(endpoint => free.invoke('saveSettings', { clientCloseType: 2, doubleInput: true, confirmSend: true, historyTranslation: false, messageSound: false, messageNotice: 'off', tgChinese: false, translation: { provider: 'openai', endpoint, model: 'public-auxiliary', apiKey: 'public-loopback-only' } }), 'http://127.0.0.1:' + server.address().port + '/v1');
    for (const platform of platformNames) await platformCases(platform);
    assert.deepEqual(report.pageErrors, []);
    report.passed = true;
  } catch (error) {
    report.error = error.stack; process.exitCode = 1;
    if (desktop && !desktop.isClosed()) report.failureHost = await desktop.evaluate(() => ({ events: window.__auxiliaryEvents, toast: document.querySelector('#toast')?.textContent, status: currentView.chatStatus }));
    if (activeGuest && !activeGuest.isClosed()) { report.failureGuest = await snapshot(activeGuest); await activeGuest.screenshot({ path: path.join(output, 'failure.png') }); }
  }
  finally {
    for (const source of [...held.keys()]) release(source);
    if (app) { try { await app.close(); report.closedNormally = true; } catch (error) { report.closeError = error.stack; report.passed = false; process.exitCode = 1; } }
    if (server) await new Promise(resolve => server.close(resolve));
    report.sourcesAfter = hashes();
    report.sourcesUnchanged = JSON.stringify(report.sourcesBefore) === JSON.stringify(report.sourcesAfter);
    if (!report.sourcesUnchanged) { report.passed = false; report.sourceChangeError = 'Sources changed during the isolated run'; process.exitCode = 1; }
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ passed: report.passed, output, checks: report.checks.length, error: report.error, sourcesUnchanged: report.sourcesUnchanged }));
  }
})();
