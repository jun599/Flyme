'use strict';

class SignalUpdate {
  constructor({ components, version, clients, installRuntime, stillEnabled, restoreSelection, onState }) {
    Object.assign(this, { components, clients, installRuntime, stillEnabled, restoreSelection, onState });
    this.state = { phase: 'idle', busy: false, version, percent: 0, message: '' };
    this.task = null;
    this.controller = null;
  }

  snapshot() { return { ...this.state }; }

  report(phase, message, extra = {}) {
    Object.assign(this.state, { phase, message, busy: ['checking', 'downloading', 'stopping', 'installing', 'reopening'].includes(phase) }, extra);
    this.onState(this.snapshot());
  }

  run() {
    if (!this.task) {
      this.controller = new AbortController();
      this.task = this.update(this.controller.signal).finally(() => {
        this.task = null;
        this.controller = null;
      });
    }
    return this.task;
  }

  close() {
    this.controller?.abort();
    // The initiating IPC reports errors. Shutdown must wait for any atomic
    // selection write and profile handoff before closing the client manager.
    return this.task?.catch(() => {});
  }

  async update(signal) {
    this.report('checking', '正在检查 Signal 更新', { percent: 0 });
    let staged, paused = false, installed = false;
    const errors = [];
    try {
      staged = await this.components.stage({ signal, onProgress: percent => {
        if (this.state.phase !== 'downloading' || percent !== this.state.percent)
          this.report('downloading', '正在下载并校验 Signal', { percent });
      } });
      signal.throwIfAborted();
      if (!staged) {
        this.report('current', 'Signal 已是最新版本');
        return this.snapshot();
      }
      this.report('stopping', '正在等待 Signal 账号安全退出');
      paused = true;
      await this.clients.pauseForUpdate({ component: true });
      signal.throwIfAborted();
      this.report('installing', '正在切换 Signal 版本');
      await this.components.activate(staged);
      installed = true;
      this.installRuntime(staged.candidate);
      this.state.version = staged.version;
    } catch (error) {
      errors.push(error);
    } finally {
      if (paused && !signal.aborted) {
        try {
          this.report('reopening', '正在用原账号重新打开 Signal');
          await this.clients.resumeAfterUpdate(this.stillEnabled, { verifyLinked: installed });
          await this.restoreSelection(installed);
        } catch (error) { errors.push(error); }
      }
      if (staged) {
        try { await this.components.discard(staged); }
        catch (error) { errors.push(error); }
      }
    }
    if (errors.length) {
      const message = (installed ? '已安装 Signal ' + this.state.version + '。' : '') + errors.map(e => e.message).join('；');
      this.report('error', message);
      throw new Error(message, { cause: errors[0] });
    }
    this.report('updated', 'Signal 已更新至 ' + this.state.version);
    return this.snapshot();
  }
}

module.exports = { SignalUpdate };
