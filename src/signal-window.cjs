'use strict';

const { spawnSignalProcess } = require('./signal-process.cjs');
const { createInterface } = require('node:readline');
const TIMEOUT_MS = 5000;
const STARTUP_TIMEOUT_MS = 30000;

class SignalWindowHost {
  constructor({ executable, parent, onFailure = () => {}, startupTimeout = STARTUP_TIMEOUT_MS }) {
    this.pending = new Map();
    this.sequence = 0;
    this.startupTimeout = startupTimeout;
    this.startupTask = null;
    this.failure = null;
    this.closing = false;
    this.closeTask = null;
    this.exitResult = null;
    this.stderr = '';
    this.onFailure = onFailure;
    this.child = spawnSignalProcess(executable, [parent.handle, String(parent.pid)], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.child.once('spawn', () => {
      // A command may have queued while Windows was creating the process.
      // Its response deadline starts after the worker confirms creation.
      for (const request of this.pending.values()) {
        clearTimeout(request.timer);
        request.timer = this.#responseTimer(request.action, request.starting);
      }
    });
    this.exit = new Promise(resolve => {
      this.child.once('close', (code, signal) => {
        const result = { code, signal };
        this.exitResult = result;
        if (this.closing && code === 0) {
          // A clean helper exit is possible only after close or EOF restores its windows.
          for (const request of this.pending.values()) {
            clearTimeout(request.timer);
            if (request.action === 'close') request.resolve({ closed: true });
            else request.reject(new Error('Signal 窗口组件已关闭'));
          }
          this.pending.clear();
        } else {
          this.#fail(this.#exitError(result));
        }
        resolve(result);
      });
    });
    this.child.once('error', error => this.#fail(error));
    this.child.stdin.on('error', error => this.#fail(error));
    createInterface({ input: this.child.stdout })
      .on('line', line => this.#onLine(line))
      .on('error', error => this.#fail(error));
    this.child.stderr.on('data', data => {
      this.stderr = (this.stderr + data.toString()).slice(-2000);
    });
  }

  #exitError({ code, signal }) {
    const status = code ?? signal;
    return new Error('Signal 窗口组件已退出（' + status + '）' + (this.stderr ? '：' + this.stderr.trim() : ''));
  }

  #onLine(line) {
    const invalid = () => this.#fail(new Error('Signal 窗口组件返回格式无效'));
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      invalid();
      return;
    }
    if (!message || !Number.isSafeInteger(message.requestId) || message.requestId < 1 ||
        message.requestId > this.sequence || typeof message.ok !== 'boolean' ||
        (message.ok ? !message.result || typeof message.result !== 'object' || Array.isArray(message.result) : typeof message.error !== 'string')) {
      invalid();
      return;
    }
    const request = this.pending.get(message.requestId);
    if (!request) return;
    if (message.ok && request.action === 'close' && message.result.closed !== true) {
      invalid();
      return;
    }
    if (!message.ok && message.uncertain === true) {
      this.#fail(new Error(message.error));
      return;
    }
    this.pending.delete(message.requestId);
    clearTimeout(request.timer);
    if (message.ok) request.resolve(message.result);
    else request.reject(new Error(message.error));
  }

  #fail(error) {
    const firstFailure = !this.failure;
    this.failure ??= error;
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
    if (firstFailure) queueMicrotask(() => this.onFailure(error));
  }

  #responseTimer(action, starting) {
    // The negotiated helper attaches each new account on its own worker. Its
    // client startup/exit lifecycle bounds the wait without poisoning peers.
    if (action === 'attach') return null;
    return setTimeout(() => this.#fail(new Error(starting
      ? 'Signal 窗口组件启动超时'
      : 'Signal 窗口操作超时：' + action)), starting ? this.startupTimeout : TIMEOUT_MS);
  }

  #request(action, input = {}, starting = false) {
    if (action !== 'close' && (this.closing || this.exitResult || this.failure)) {
      return Promise.reject(this.failure ?? new Error('Signal 窗口组件已关闭'));
    }
    const requestId = ++this.sequence;
    return new Promise((resolve, reject) => {
      const line = JSON.stringify({ ...input, requestId, action }) + '\n';
      const timer = this.child.pid ? this.#responseTimer(action, starting)
        : setTimeout(() => this.#fail(new Error('Signal 窗口组件进程创建超时')), STARTUP_TIMEOUT_MS);
      this.pending.set(requestId, { action, id: input.id, pid: input.pid, starting, resolve, reject, timer });
      this.child.stdin.write(line, error => {
        if (error) this.#fail(error);
      });
    });
  }

  async attach(id, child) {
    // Cold CLR startup can outlast a window operation. The existing read-only
    // query proves the helper has validated the parent and is serving requests.
    this.startupTask ??= this.#focusState(true).catch(error => { this.#fail(error); throw error; });
    await this.startupTask;
    return this.#confirmIsolation(await this.#request('attach', { id, ...child }));
  }
  async joinAfterClientExit(id, attachTask) {
    const expired = Symbol();
    let settled = false;
    const done = Promise.resolve(attachTask).finally(() => { settled = true; });
    let timer;
    try {
      const result = await Promise.race([done,
        new Promise(resolve => { timer = setTimeout(() => resolve(expired), TIMEOUT_MS); })]);
      if (result !== expired) return result;
      // The owned process has exited, so it has no HWND to expose. A healthy
      // helper can continue serving peers even if this old attach is wedged.
      const error = new Error('Signal 子进程已退出，未收到该账号的窗口嵌入结果');
      for (const [key, request] of this.pending) {
        if (request.action !== 'attach' || request.id !== id) continue;
        this.pending.delete(key);
        clearTimeout(request.timer);
        request.reject(error);
        const result = await this.#request('discard-exited', { id, pid: request.pid, attachRequestId: key });
        if (result.discarded !== true) throw new Error('Signal 窗口组件未确认释放已退出的账号');
        throw error;
      }
      await this.focusState();
      if (settled) return await done;
      throw error;
    } finally { clearTimeout(timer); }
  }
  bounds(id, bounds) { return this.#request('bounds', { id, ...bounds }); }
  async visible(id, visible) {
    const state = await this.#request('visible', { id, visible });
    return visible ? state : this.#confirmIsolation(state);
  }
  #confirmIsolation(state) {
    if (state.isolated !== true || state.parked !== true || state.visible !== false) {
      const error = new Error('Signal 窗口组件未确认账号隔离，请检查窗口组件版本');
      this.#fail(error);
      throw error;
    }
    return state;
  }
  focus(id, { pointerOnly = false } = {}) { return this.#request('focus', { id, pointerOnly }); }
  focusState() { return this.#focusState(false); }
  async #focusState(starting) {
    const result = await this.#request('focus-state', starting ? { requireIsolatedAttach: true } : {}, starting);
    if (starting && result.parallelAttach !== true) throw new Error('Signal 窗口组件版本不支持独立嵌入账号');
    if (Object.keys(result).length !== (starting ? 2 : 1) || !Object.hasOwn(result, 'id') ||
        result.id !== null && (typeof result.id !== 'string' || !/^[\w-]{1,100}$/.test(result.id))) {
      throw new Error('Signal 窗口组件返回的焦点状态无效');
    }
    return result;
  }
  detach(id) { return this.#request('detach', { id }); }

  close() {
    if (!this.closeTask) {
      this.closing = true;
      const task = this.#closeHelper();
      this.closeTask = task;
      const release = () => { this.closeTask = null; };
      task.then(release, release);
    }
    return this.closeTask;
  }

  async #closeHelper() {
    // Closing prevents the waiting attach from ever being sent. Give the
    // startup probe its own deadline, then still try normal helper shutdown.
    if (this.startupTask) await this.startupTask.catch(() => {});
    if (!this.exitResult && !this.child.stdin.writableEnded) {
      try {
        // If close is the first command, the worker can still be creating
        // the helper and the CLR has not acknowledged any request yet.
        await this.#request('close', {}, this.sequence === 0);
        this.child.stdin.end();
      } catch (error) {
        if (!this.exitResult) {
          this.#fail(error);
          // Keep the helper available to retry after the manager stops its clients.
          throw error;
        }
      }
    }
    const result = await this.#waitForExit();
    if (!result) {
      const error = new Error('Signal 窗口组件未按时退出，窗口恢复未确认');
      this.#fail(error);
      throw error;
    }
    if (result.code !== 0) throw this.#exitError(result);
  }

  async #waitForExit() {
    if (this.exitResult) return this.exitResult;
    let timer;
    try { return await Promise.race([
      this.exit,
      new Promise(resolve => { timer = setTimeout(() => resolve(null), TIMEOUT_MS); })
    ]); } finally { clearTimeout(timer); }
  }

  async retireAfterClientsExit() {
    if (this.exitResult) return;
    try { await this.close(); }
    catch (error) {
      if (this.exitResult) return;
      // With no surviving client HWND, a wedged helper has nothing left to
      // restore. Use the process handle owned by this instance, never a PID scan.
      this.child.kill();
      if (!await this.#waitForExit()) throw new Error('旧 Signal 窗口组件未退出，无法重新启动', { cause: error });
    }
  }
}

module.exports = { SignalWindowHost };
