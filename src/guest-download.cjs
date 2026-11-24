'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { renameFileSync } = require('./atomic-file.cjs');

async function commitDownload(source, filePath) {
  const target = path.resolve(filePath);
  try {
    renameFileSync(source, target);
    return { saved: true, filePath: target };
  } catch (error) {
    if (error.code !== 'EXDEV') throw error;
  }
  const temporary = path.join(path.dirname(target), '.flyme-download-' + randomUUID() + '.tmp');
  try {
    // Copy beside the destination, so the final rename stays on one volume.
    // The old destination remains intact if copying or replacement fails.
    await fs.promises.copyFile(source, temporary, fs.constants.COPYFILE_EXCL);
    const handle = await fs.promises.open(temporary, 'r+');
    try { await handle.sync(); } finally { await handle.close(); }
    renameFileSync(temporary, target);
    return { saved: true, filePath: target };
  } finally {
    await fs.promises.rm(temporary, { force: true });
  }
}

// Called directly inside will-download. Everything before the first await must
// keep Electron's synchronous target-selection contract intact.
async function handleGuestDownload({ item, waitForHidden, reserveModal, showSaveDialogSync, showSaveDialog, temporaryRoot = os.tmpdir() }) {
  let modal, defaultPath;
  try { defaultPath = path.basename(item.getFilename()); modal = reserveModal(); }
  catch (error) { item.cancel(); throw error; }
  const hidden = Promise.resolve(modal.hidden);
  // A synchronous picker/setup error can finish before the hide promise settles.
  // Observe it now; the normal path still awaits and propagates its failure.
  hidden.catch(() => {});
  let released = false;
  const finish = () => { if (!released) { released = true; modal.finish(); } };

  if (!waitForHidden) {
    let result;
    try {
      const filePath = showSaveDialogSync({ title: '保存网页下载', defaultPath });
      if (filePath) { item.setSavePath(filePath); result = { saved: true, filePath }; }
      else { item.cancel(); result = { canceled: true }; }
    } catch (error) { item.cancel(); throw error; }
    finally { finish(); }
    await hidden;
    return result;
  }

  let directory, terminal;
  const completed = new Promise(resolve => item.once('done', (_event, state) => { terminal = state; resolve(state); }));
  try {
    directory = fs.mkdtempSync(path.join(temporaryRoot, 'flyme-download-'));
    const extension = path.extname(defaultPath);
    const staged = path.join(directory, 'response' + (/^\.[a-z\d]{1,16}$/i.test(extension) ? extension : '.download'));
    item.setSavePath(staged);
    let selection;
    try {
      await hidden;
      if (terminal && terminal !== 'completed') throw new Error('网页下载未完成：' + terminal);
      selection = await showSaveDialog({ title: '保存网页下载', defaultPath });
    } finally { finish(); }
    if (selection.canceled || !selection.filePath) {
      if (!terminal) item.cancel();
      await completed;
      return { canceled: true };
    }
    const state = await completed;
    if (state !== 'completed') throw new Error('网页下载未完成：' + state);
    return await commitDownload(staged, selection.filePath);
  } catch (error) {
    if (!terminal) { item.cancel(); await completed; }
    throw error;
  } finally {
    finish();
    // Only this operation's freshly allocated private directory is removed.
    // Cancellation may release Chromium's file handle on a later I/O turn.
    if (directory) await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
}
module.exports = { handleGuestDownload };
