'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { handleGuestDownload } = require('../src/guest-download.cjs');

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
class Download extends EventEmitter {
  callbackActive = true;
  state = 'progressing';
  canceled = false;
  getFilename() {
    assert.equal(this.state, 'progressing', 'DownloadItem may be destroyed after done');
    return 'report.bin';
  }
  setSavePath(value) {
    assert.equal(this.callbackActive, true, 'setSavePath must run before will-download returns');
    this.savePath = value;
  }
  complete(state = 'completed', bytes = 'downloaded response') {
    if (state === 'completed') fs.writeFileSync(this.savePath, bytes);
    this.state = state;
    this.emit('done', {}, state);
  }
  cancel() { this.canceled = true; this.complete('cancelled'); }
}
function fixture(t) {
  const directory = fs.mkdtempSync(path.join(__dirname, '../output/guest-download-'));
  const temporaryRoot = path.join(directory, 'staging');
  fs.mkdirSync(temporaryRoot);
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const item = new Download(), hidden = deferred(), picker = deferred(), opened = deferred();
  let finished = 0, dialogs = 0;
  const target = path.join(directory, 'selected.bin');
  const options = {
    item, temporaryRoot, waitForHidden: true,
    reserveModal: () => ({ hidden: hidden.promise, finish: () => { finished++; } }),
    showSaveDialogSync: () => { throw new Error('Unexpected synchronous picker'); },
    showSaveDialog: async () => { dialogs++; opened.resolve(); return picker.promise; },
  };
  return { directory, temporaryRoot, item, hidden, picker, opened, options, target,
    finished: () => finished, dialogs: () => dialogs };
}

test('original download is staged synchronously and its completed response is saved only after hiding and selection', async t => {
  const f = fixture(t);
  fs.writeFileSync(f.target, 'previous file');
  const task = handleGuestDownload(f.options);
  assert.equal(typeof f.item.savePath, 'string');
  assert.equal(path.dirname(path.dirname(f.item.savePath)), f.temporaryRoot);
  f.item.callbackActive = false;
  f.item.complete();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.dialogs(), 0);
  assert.equal(fs.readFileSync(f.target, 'utf8'), 'previous file');
  f.hidden.resolve();
  await f.opened.promise;
  f.picker.resolve({ canceled: false, filePath: f.target });
  assert.deepEqual(await task, { saved: true, filePath: f.target });
  assert.equal(fs.readFileSync(f.target, 'utf8'), 'downloaded response');
  assert.deepEqual(fs.readdirSync(f.temporaryRoot), []);
  assert.equal(f.finished(), 1);
});

test('closing the picker releases the modal while the original response continues downloading', async t => {
  const f = fixture(t), task = handleGuestDownload(f.options);
  f.item.callbackActive = false;
  f.hidden.resolve();
  await f.opened.promise;
  f.picker.resolve({ canceled: false, filePath: f.target });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.finished(), 1);
  assert.equal(fs.existsSync(f.target), false);
  f.item.complete();
  await task;
  assert.equal(fs.readFileSync(f.target, 'utf8'), 'downloaded response');
});

test('canceling the picker cancels the original item and cleans staging without touching an existing target', async t => {
  const f = fixture(t), task = handleGuestDownload(f.options);
  fs.writeFileSync(f.target, 'keep');
  f.item.callbackActive = false;
  f.hidden.resolve();
  await f.opened.promise;
  f.picker.resolve({ canceled: true, filePath: f.target });
  assert.deepEqual(await task, { canceled: true });
  assert.equal(f.item.canceled, true);
  assert.equal(fs.readFileSync(f.target, 'utf8'), 'keep');
  assert.deepEqual(fs.readdirSync(f.temporaryRoot), []);
  assert.equal(f.finished(), 1);
});

test('hiding failure cancels the original request before any picker and cleans private staging', async t => {
  const f = fixture(t), task = handleGuestDownload(f.options);
  const rejected = assert.rejects(task, /hide failed/);
  f.item.callbackActive = false;
  f.hidden.reject(new Error('hide failed'));
  await rejected;
  assert.equal(f.dialogs(), 0);
  assert.equal(f.item.canceled, true);
  assert.deepEqual(fs.readdirSync(f.temporaryRoot), []);
  assert.equal(f.finished(), 1);
});

test('an interrupted response cannot replace the chosen target or leave temporary files', async t => {
  const f = fixture(t), task = handleGuestDownload(f.options);
  const rejected = assert.rejects(task, /interrupted/);
  fs.writeFileSync(f.target, 'previous file');
  f.hidden.resolve();
  await f.opened.promise;
  f.picker.resolve({ canceled: false, filePath: f.target });
  f.item.complete('interrupted');
  await rejected;
  assert.equal(fs.readFileSync(f.target, 'utf8'), 'previous file');
  assert.deepEqual(fs.readdirSync(f.temporaryRoot), []);
});

test('failed final replacement preserves the target and leaves no temporary files', async t => {
  const f = fixture(t), task = handleGuestDownload(f.options);
  fs.mkdirSync(f.target);
  fs.writeFileSync(path.join(f.target, 'keep.txt'), 'keep');
  const rejected = assert.rejects(task);
  f.hidden.resolve();
  await f.opened.promise;
  f.picker.resolve({ canceled: false, filePath: f.target });
  f.item.complete();
  await rejected;
  assert.equal(fs.readFileSync(path.join(f.target, 'keep.txt'), 'utf8'), 'keep');
  assert.deepEqual(fs.readdirSync(f.directory).sort(), ['selected.bin', 'staging']);
  assert.deepEqual(fs.readdirSync(f.temporaryRoot), []);
});

test('a completed download crosses volumes through a complete sibling copy before replacing its target', async t => {
  const f = fixture(t);
  if (fs.statSync(os.tmpdir()).dev === fs.statSync(f.directory).dev) {
    t.skip('The system temporary directory and workspace share a volume');
    return;
  }
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'flyme-download-cross-volume-'));
  t.after(() => fs.rmSync(temporaryRoot, { recursive: true, force: true }));
  fs.writeFileSync(f.target, 'previous file');
  const task = handleGuestDownload({ ...f.options, temporaryRoot });
  f.item.callbackActive = false;
  const bytes = Buffer.alloc(1024 * 1024, 0x5a);
  f.item.complete('completed', bytes);
  f.hidden.resolve();
  await f.opened.promise;
  f.picker.resolve({ canceled: false, filePath: f.target });
  await task;
  assert.deepEqual(fs.readFileSync(f.target), bytes);
  assert.deepEqual(fs.readdirSync(temporaryRoot), []);
  assert.deepEqual(fs.readdirSync(f.directory).sort(), ['selected.bin', 'staging']);
});

test('canceling after the original download completed deletes staging without calling the finished item', async t => {
  const f = fixture(t), task = handleGuestDownload(f.options);
  f.item.callbackActive = false;
  f.item.complete();
  f.item.cancel = () => { throw new Error('DownloadItem already destroyed'); };
  f.hidden.resolve();
  await f.opened.promise;
  f.picker.resolve({ canceled: true });
  assert.deepEqual(await task, { canceled: true });
  assert.deepEqual(fs.readdirSync(f.temporaryRoot), []);
});

test('without an open Signal the existing synchronous picker and destination contract are preserved', async t => {
  const f = fixture(t);
  const task = handleGuestDownload({ ...f.options, waitForHidden: false, showSaveDialogSync: () => f.target });
  assert.equal(f.item.savePath, f.target);
  assert.equal(f.finished(), 1);
  f.item.callbackActive = false;
  f.hidden.resolve();
  assert.deepEqual(await task, { saved: true, filePath: f.target });
  assert.equal(f.dialogs(), 0);
  assert.deepEqual(fs.readdirSync(f.temporaryRoot), []);
});

test('canceling the synchronous picker leaves no staged request', async t => {
  const f = fixture(t);
  const task = handleGuestDownload({ ...f.options, waitForHidden: false, showSaveDialogSync: () => undefined });
  f.hidden.resolve();
  assert.deepEqual(await task, { canceled: true });
  assert.equal(f.item.canceled, true);
  assert.equal(f.item.savePath, undefined);
  assert.equal(f.finished(), 1);
});

test('a synchronous staging setup failure cancels the item and releases the modal', async t => {
  const f = fixture(t);
  f.item.setSavePath = () => { throw new Error('destination setup failed'); };
  f.hidden.resolve();
  await assert.rejects(handleGuestDownload(f.options), /destination setup failed/);
  assert.equal(f.item.canceled, true);
  assert.equal(f.dialogs(), 0);
  assert.equal(f.finished(), 1);
  assert.deepEqual(fs.readdirSync(f.temporaryRoot), []);
});

test('a session download failure is reported to its current source view after the first view was recreated', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/main.cjs'), 'utf8');
  const start = source.indexOf('  if (!ses.freeDownloadHandler)');
  const end = source.indexOf('  if(bounds)view.setBounds', start);
  const ses = new EventEmitter(), first = { id: 'account', view: { webContents: {} } };
  const current = { id: 'account', view: { webContents: {} } }, reports = [];
  const scope = {
    ses, record: first, views: new Map([['account', current]]), signalClients: null,
    reserveNativeModal() {}, win: {}, dialog: {},
    require: () => ({ handleGuestDownload: async () => { throw new Error('save failed'); } }),
    reportView: (record, value) => reports.push({ record, value }),
    showError: error => { throw error; },
  };
  vm.runInNewContext(source.slice(start, end), scope);
  ses.emit('will-download', {}, {}, current.view.webContents);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reports.length, 1);
  assert.equal(reports[0].record, current);
  assert.match(reports[0].value.error, /save failed/);
});
