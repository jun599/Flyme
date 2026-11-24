'use strict';

const { setTimeout: delay } = require('node:timers/promises');

function observeSignalFocus(presenter, registration, accountId) {
  const controller = new AbortController();
  const { signal } = controller;
  const task = (async () => {
    let focused = false;
    while (!signal.aborted) {
      const { id } = await presenter.focusState();
      if (signal.aborted) return;
      const next = id === accountId;
      if (next !== focused) {
        registration.notify('focus', { focused: next });
        focused = next;
      }
      try {
        await delay(250, undefined, { signal });
      } catch (error) {
        if (!signal.aborted || error.code !== 'ABORT_ERR') throw error;
      }
    }
  })();
  // Teardown awaits the original task and reports any polling or notify failure.
  task.catch(() => {});
  return {
    async stop() {
      controller.abort();
      await task;
    }
  };
}

module.exports = { observeSignalFocus };
