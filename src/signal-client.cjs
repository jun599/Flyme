'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { spawnSignalProcess } = require('./signal-process.cjs');
const { SignalLocalBridge } = require('./signal-bridge.cjs');
const { clearInactiveSignalCaches } = require('./signal-translation.cjs');
const PROCESS_START_TIMEOUT = 90000;

function signalProfileDirectory(dataDirectory, accountId) {
  if (typeof accountId !== 'string' || !accountId || accountId.length > 100) throw new Error('Signal 账号标识无效');
  return path.join(path.resolve(dataDirectory), 'signal', createHash('sha256').update(accountId).digest('hex'));
}

function childEnvironment() {
  const allowed = new Set(['path', 'systemroot', 'windir', 'comspec', 'temp', 'tmp', 'userprofile', 'localappdata', 'appdata', 'programdata', 'programfiles', 'programfiles(x86)', 'programw6432', 'homedrive', 'homepath', 'os', 'processor_architecture', 'number_of_processors']);
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => allowed.has(name.toLowerCase())));
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  // The launch phase can fail before the handshake waiter is reached.
  promise.catch(() => {});
  return { promise, resolve, reject };
}

async function within(promise, milliseconds) {
  let timer;
  try { return await Promise.race([promise.then(() => true), new Promise(resolve => { timer = setTimeout(() => resolve(false), milliseconds); })]); }
  finally { clearTimeout(timer); }
}

class SignalClients {
  constructor({ runtime, getRuntime = () => runtime, dataDirectory, cacheDirectory, getAccount, createSession, createPresenter, onChange = () => {}, startupTimeout = PROCESS_START_TIMEOUT, shutdownTimeout = 5000 }) {
    Object.assign(this, { getRuntime, dataDirectory, cacheDirectory, getAccount, createSession, createPresenter, onChange, startupTimeout, shutdownTimeout });
    this.records = new Map();
    this.bridgeTask = null;
    this.presenter = null;
    this.nativeTask = Promise.resolve();
    this.presentation = null;
    this.presentationRevision = 0;
    this.closed = false;
    this.closeTask = null;
    this.bridge = new SignalLocalBridge({
      onReady: (id, identity) => {
        const record = this.records.get(id);
        if (record) {
          record.authenticated = true;
          this.#ready(record, identity).catch(error => this.#fail(record, error));
        }
      },
      onState: (id, state) => {
        const record = this.records.get(id);
        if (!record || record.stopping) return;
        Object.assign(record, state);
        this.#changed(record);
      },
      onContext: (id, context) => {
        const record = this.records.get(id);
        if (!record || record.stopping) return;
        record.session.changeConversation(context.conversationId);
        record.context = context;
        this.#changed(record);
      },
      onDisconnect: (id, error) => {
        const record = this.records.get(id);
        if (!record || record.stopping) return;
        record.connected = false;
        this.#fail(record, error);
      },
      onPointerFocus: id => {
        const record = this.records.get(id);
        if (record) this.focusFromPointer(id).catch(error => this.#fail(record, error));
      }
    });
  }

  snapshot(id) {
    const record = this.records.get(id);
    if (!record) return { status: 'closed', open: false, error: '', linked: false, unread: null };
    return {
      status: record.error ? 'error' : record.stopping ? 'stopping' : record.connected ? 'ready' : 'starting',
      open: !!record.child && !record.exited,
      error: record.error || '',
      generation: record.generation,
      pid: record.child?.pid || null,
      linked: record.linked,
      unread: record.unread,
      context: record.context || { conversationId: '', conversationTitle: '', conversationType: 'unknown' }
    };
  }

  openAccountIds() { return [...this.records.keys()].filter(id => this.snapshot(id).open); }

  ensureStarted(id) {
    if (this.closed) return Promise.reject(new Error('Signal 管理器已关闭'));
    if (this.pausedForUpdate) return Promise.reject(new Error('正在准备更新，Signal 暂停启动'));
    if (this.presenterError) return Promise.reject(new Error('Signal 窗口组件故障，请点击“重新启动 Signal”：' + this.presenterError.message));
    const previous = this.records.get(id);
    if (previous?.stopping) return this.#stop(previous).then(() => {
      if (this.records.get(id) === previous) this.records.delete(id);
      return this.ensureStarted(id);
    });
    if (previous) return previous.startTask;
    const account = this.getAccount(id);
    if (!account || account.platform !== 'signal' || account.isOff) return Promise.reject(new Error('Signal 账号未启用'));
    if (account.proxy?.enabled) return Promise.reject(new Error('Signal 子客户端暂不支持账号代理，请先关闭该账号的代理设置'));
    const profile = signalProfileDirectory(this.dataDirectory, id);
    const record = { id, profile, generation: randomUUID(), ready: deferred(), linked: null, unread: null, connected: false, attached: false, visibility: 'hidden', focused: false, stopping: false, error: '', exited: false };
    this.records.set(id, record);
    record.launchTask = this.#launch(record);
    record.startTask = record.launchTask.then(() => record.ready.promise).then(() => this.snapshot(id)).catch(async error => {
      if (!record.stopping) record.error = error.message;
      await this.#stop(record);
      throw error;
    });
    this.#changed(record);
    return record.startTask;
  }

  async #launch(record) {
    const runtime = this.getRuntime();
    this.bridgeTask ||= this.bridge.start();
    await this.bridgeTask;
    if (this.cacheClearTask) await this.cacheClearTask;
    if (record.stopping || this.closed) throw new Error('Signal 启动已取消');
    fs.mkdirSync(record.profile, { recursive: true });
    record.session = this.createSession(record.id);
    this.#spawnClient(record, runtime);
  }

  #spawnClient(record, runtime) {
    record.exited = false;
    const currentSession = () => {
      if (record.stopping || this.records.get(record.id) !== record) throw new Error('Signal 翻译连接已关闭');
      return record.session;
    };
    record.registration = this.bridge.register(record.id, {
      configuration: id => currentSession().configuration(id),
      cancel: id => currentSession().cancel(id),
      configure: () => record.session.configure(),
      request: payload => {
        const session = currentSession();
        if (payload.direction === 'outgoing' && (payload.conversationId !== record.context?.conversationId || payload.conversationType !== record.context?.conversationType)) throw new Error('Signal 当前聊天已变化');
        return session.request(payload);
      }
    });
    const { url, token } = record.registration;
    const child = record.child = spawnSignalProcess(runtime.executable, runtime.args, {
      cwd: runtime.cwd || path.dirname(runtime.executable),
      windowsHide: true,
      stdio: 'ignore',
      // An unpackaged official source build otherwise defaults to staging services.
      env: { ...childEnvironment(), NODE_ENV: 'production', FLYME_SIGNAL_URL: url, FLYME_SIGNAL_TOKEN: token, FLYME_SIGNAL_ACCOUNT_ID: record.id, FLYME_SIGNAL_DATA_DIR: record.profile }
    });
    record.exit = new Promise(resolve => {
      child.once('exit', (code, signal) => {
        record.exited = true;
        resolve({ code, signal });
        // A new host can start while the previous managed client is still
        // flushing its database with the same Electron single-instance lock.
        if (code === 75 && !record.stopping && !record.authenticated) {
          this.#waitForProfile(record, runtime).catch(error => this.#fail(record, error));
          return;
        }
        if (!record.stopping) this.#fail(record, new Error('Signal 子客户端已退出（' + (code ?? signal) + '）'));
      });
      child.on('error', error => {
        // A failed kill also emits error. Only a failed spawn proves no process exists.
        if (!child.pid) { record.exited = true; resolve({ error }); }
        record.error ||= error.message;
        record.ready.reject(error);
        if (child.pid && !record.stopping) this.#fail(record, error);
      });
    });
    child.once('spawn', () => {
      clearTimeout(record.timer);
      if (record.stopping) return;
      record.registration.bindProcess(child.pid);
      // The handshake deadline starts after CreateProcess returns, as it did
      // before process creation moved off the UI thread.
      record.timer = setTimeout(() => record.ready.reject(new Error('Signal 子客户端启动超时')), this.startupTimeout);
    });
    record.timer = setTimeout(() => record.ready.reject(new Error('Signal 子客户端创建进程超时')), PROCESS_START_TIMEOUT);
  }

  async #waitForProfile(record, runtime) {
    clearTimeout(record.timer);
    record.profileDeadline ??= Date.now() + this.shutdownTimeout;
    const remaining = record.profileDeadline - Date.now();
    if (remaining <= 0) throw new Error('原 Signal 实例仍在使用该账号目录，请等待其退出后重试');
    // Each candidate owns its own PID binding and one-use bridge token.
    await record.registration.close();
    if (record.stopping || this.closed) return;
    record.retryDelay = Math.min((record.retryDelay || 250) * 2, 5000);
    record.timer = setTimeout(() => {
      if (record.stopping || this.closed) return;
      try { this.#spawnClient(record, runtime); } catch (error) { this.#fail(record, error); }
    }, Math.min(record.retryDelay, remaining));
  }

  async #ready(record, identity) {
    const id = record.id;
    if (this.records.get(id) !== record || record.stopping) return;
    await this.#native(async () => {
      if (record.stopping || this.records.get(id) !== record) return;
      if (!this.presenter) {
        const presenter = this.createPresenter(error => {
          if (this.presenter === presenter) this.#presenterFailure(error);
        });
        this.presenter = presenter;
      }
      if (record.attached) await this.presenter.detach(id);
      await this.presenter.attach(id, identity);
      record.attached = true;
      record.connected = true;
      await this.#present(record, false);
    });
    if (record.stopping || this.records.get(id) !== record) return;
    clearTimeout(record.timer);
    this.#scheduleFocus();
    record.ready.resolve();
    this.#changed(record);
  }

  #changed(record) { this.onChange(record.id, this.snapshot(record.id)); }

  #native(operation) {
    const task = this.nativeTask.then(operation);
    this.nativeTask = task.catch(() => {});
    return task;
  }

  async #hideNative(id) {
    const state = await this.presenter.visible(id, false);
    if (state?.visible === true) throw new Error('Signal 窗口仍然可见');
  }

  async #present(record, active) {
    try {
      await record.registration.present(active);
      record.visibility = active ? 'visible' : 'hidden';
    }
    catch (error) {
      // An unacknowledged show may still be queued in the child. Stop that
      // process before releasing the native queue to another presentation.
      // Do not await stopTask here: its detach step uses this same queue.
      this.#fail(record, error);
      let hideError;
      try { if (record.attached && !record.exited) await this.#hideNative(record.id); }
      catch (failure) { hideError = failure; }
      if (record.child && !record.exited && !await within(record.exit, this.shutdownTimeout * 2 + 1000)) {
        this.#presenterFailure(new Error('Signal 显示状态未确认且子客户端未退出'));
      } else if (hideError) {
        // A child can exit between the check and the helper's HWND lookup.
        // Its confirmed exit removes the late-show risk. Transport/helper
        // failures are still delivered globally through the presenter callback.
        record.error += '；窗口清理：' + hideError.message;
        this.#changed(record);
      }
      throw error;
    }
  }

  #fail(record, error) {
    if (this.records.get(record.id) !== record || record.stopping) return;
    record.error = error.message;
    record.ready.reject(error);
    this.#changed(record);
    this.#stop(record).catch(failure => { record.error = failure.message; this.#changed(record); });
  }

  #presenterFailure(error) {
    this.presenterError = error;
    clearTimeout(this.focusTimer);
    this.focusTimer = null;
    this.presentation = null;
    this.presentationRevision++;
    for (const record of this.records.values()) this.#fail(record, error);
  }

  recoverPresenter() {
    if (!this.presenterError) return Promise.resolve();
    if (!this.presenterRecovery) {
      const task = (async () => {
        // A failed attach may have reparented a window before its reply was lost.
        // Retire the helper only after every owned process and HWND is gone.
        await Promise.all([...this.records.values()].map(record => this.#stop(record)));
        await this.#native(async () => {
          if (this.closed) throw new Error('Signal 管理器已关闭');
          await this.presenter?.retireAfterClientsExit();
          this.presenter = null;
          this.presenterError = null;
        });
      })();
      this.presenterRecovery = task.finally(() => { this.presenterRecovery = null; });
    }
    return this.presenterRecovery;
  }

  #setFocus(record, focused) {
    if (record.focused === focused) return;
    record.focused = focused;
    if (record.connected && !record.stopping) {
      try { record.registration.notify('focus', { focused }); }
      catch (error) { this.#fail(record, error); }
    }
  }

  async #readFocus() {
    const { id } = await this.presenter.focusState();
    if (this.closed) return;
    if (id !== null && !this.records.get(id)?.attached) throw new Error('Signal 焦点状态指向未知窗口');
    for (const record of this.records.values()) {
      this.#setFocus(record, id === record.id && this.presentation === record.id && record.connected && !record.stopping);
    }
  }

  #scheduleFocus() {
    if (this.focusTimer || this.closed || this.presenterError ||
        ![...this.records.values()].some(record => record.connected && record.attached && !record.stopping)) return;
    // One native query covers all accounts. Publish only changes, without UI IPC.
    this.focusTimer = setTimeout(async () => {
      try {
        await this.#native(async () => {
          if (!this.closed && !this.presenterError) await this.#readFocus();
        });
      } catch (error) {
        this.#presenterFailure(error);
      } finally {
        this.focusTimer = null;
        this.#scheduleFocus();
      }
    }, 250);
    this.focusTimer.unref();
  }

  focusFromPointer(id) {
    const record = this.records.get(id), revision = this.presentationRevision;
    const current = () => !this.closed && !this.presenterError &&
      this.presentation === id && this.presentationRevision === revision &&
      this.records.get(id) === record && record?.connected && record.attached &&
      record.visibility === 'visible' && !record.stopping && !record.exited;
    if (!current()) return Promise.resolve(false);
    return this.#native(async () => {
      if (!current()) return false;
      // A click can wait behind resize/hide work. The native guard also checks
      // that the pointer is still over this client before moving keyboard focus.
      const result = await this.presenter.focus(id, { pointerOnly: true });
      if (!current()) return false;
      await this.#readFocus();
      return result.focused;
    });
  }

  setPresentation(id, bounds, { focus = false } = {}) {
    const previous = this.presentation;
    // Resizing the same account must not cancel an in-flight show or its focus.
    // Explicit hides and target changes remain barriers, including A -> hide -> A.
    if (id === null || id !== previous) this.presentationRevision++;
    const revision = this.presentationRevision;
    this.presentation = id;
    if (previous && previous !== id) this.records.get(previous)?.session?.deactivate();
    // Attach starts hidden. An earlier queued show is invalidated by revision;
    // a show already issued to Windows must still finish and be hidden.
    if (id === null && !this.presenterError && [...this.records.values()].every(record => record.visibility === 'hidden' || record.exited)) {
      return Promise.resolve();
    }
    return this.#native(async () => {
      if (this.presenterError) {
        if (id !== null) throw this.presenterError;
        // A broken helper cannot confirm a hide. Its failure has already
        // started shutdown of all children; their exit also destroys the HWNDs.
        const exits = [...this.records.values()].filter(record => record.child && !record.exited).map(record => record.exit);
        if (exits.length && !await within(Promise.all(exits), this.shutdownTimeout * 2 + 1000)) {
          throw new Error('Signal 子客户端尚未退出，无法确认窗口已隐藏', { cause: this.presenterError });
        }
        return;
      }
      for (const record of this.records.values()) {
        if (!record.attached || record.visibility === 'hidden') continue;
        if (record.stopping) {
          // Shutdown quiesces display requests, but the window can remain visible.
          // Wait for process exit, not stopTask: its detach needs this same queue.
          if (!record.exited && !await within(record.exit, this.shutdownTimeout * 2 + 1000)) {
            throw new Error('Signal 子客户端尚未退出，无法确认窗口已隐藏');
          }
          record.visibility = 'hidden';
          this.#setFocus(record, false);
          continue;
        }
        if (revision === this.presentationRevision && record.id === id && record.connected) continue;
        await this.#hideNative(record.id);
        this.#setFocus(record, false);
        if (record.connected && !record.stopping) await this.#present(record, false);
      }
      const record = this.records.get(id);
      const current = () => revision === this.presentationRevision && record?.connected && record.attached && !record.stopping && this.records.get(id) === record;
      if (!current()) return;
      const windowState = await this.presenter.bounds(id, bounds);
      if (!current()) return;
      if (record.visibility !== 'visible' || windowState?.visible === false) {
        const previousVisibility = record.visibility;
        record.visibility = 'unconfirmed';
        await this.presenter.visible(id, true);
        if (!current()) {
          await this.#hideNative(id);
          record.visibility = previousVisibility;
          return;
        }
        await this.#present(record, true);
        if (!current()) {
          await this.#hideNative(id);
          if (record.connected && !record.stopping) await this.#present(record, false);
          return;
        }
      }
      if (focus) {
        await this.presenter.focus(id);
        await this.#readFocus();
      }
    });
  }

  configure(id) {
    for (const record of this.records.values()) {
      if (id && record.id !== id || record.stopping || !record.session) continue;
      record.session.configure();
      this.#publishRevision(record, 'configuration');
    }
  }

  #publishRevision(record, event) {
    if (!record.registration?.ready || record.stopping) return;
    try { record.registration.notify(event, { revision: record.session.revision }); }
    catch (error) { this.#fail(record, error); }
  }

  clearCache() {
    if (!this.cacheClearTask) {
      const task = (async () => {
        const results = await Promise.allSettled([...this.records.values()].filter(record => !record.stopping && record.session).map(async record => {
          record.session.configure();
          try { await record.session.clearCache(); }
          catch (error) {
            this.#publishRevision(record, 'configuration');
            throw error;
          }
          this.#publishRevision(record, 'clear-translations');
        }));
        const failed = results.find(result => result.status === 'rejected');
        if (failed) throw failed.reason;
        await Promise.all([...this.records.values()].filter(record => record.stopping && record.session).map(record => record.stopTask));
        if (this.cacheDirectory) await clearInactiveSignalCaches(this.cacheDirectory);
      })();
      this.cacheClearTask = task;
      const release = () => { this.cacheClearTask = null; };
      task.then(release, release);
    }
    return this.cacheClearTask;
  }

  stop(id) {
    const record = this.records.get(id);
    return record ? this.#stop(record) : Promise.resolve();
  }

  async pauseForUpdate() {
    const records = [...this.records.values()];
    // Include launches that have allocated a record but do not yet have a PID.
    this.pausedForUpdate = records.filter(record => !record.stopping).map(record => record.id);
    const results = await Promise.allSettled(records.map(record => this.#stop(record, { forUpdate: true })));
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw new Error('Signal 退出准备失败：' + failure.reason.message, { cause: failure.reason });
  }

  async resumeAfterUpdate(stillEnabled) {
    const ids = this.pausedForUpdate || [];
    this.pausedForUpdate = null;
    if (this.closed) return;
    const restart = ids.filter(id => stillEnabled(id) && !this.snapshot(id).open);
    const results = await Promise.allSettled(restart.map(id => this.ensureStarted(id)));
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw new Error('Signal 重新打开失败：' + failure.reason.message, { cause: failure.reason });
  }

  #stop(record, { forUpdate = false } = {}) {
    if (record.stopTask) return record.stopTask;
    record.stopping = true;
    record.ready.reject(new Error('Signal 客户端已关闭'));
    if (this.presentation === record.id) { this.presentation = null; this.presentationRevision++; }
    record.stopTask = (async () => {
      // Launch only allocates resources; it never waits on this stop operation.
      try { await record.launchTask; } catch (error) { if (!record.error && error.message !== 'Signal 启动已取消') record.error = error.message; }
      clearTimeout(record.timer);
      record.session?.deactivate();
      const canRequestShutdown = record.registration?.ready;
      record.registration?.quiesce();
      if (canRequestShutdown) {
        try { record.registration.notify('shutdown'); } catch (error) { record.error ||= error.message; }
      }
      if (record.child && !record.exited) {
        // An authenticated client also calls app.quit() on transport loss.
        if (!record.authenticated || !await within(record.exit, this.shutdownTimeout)) {
          if (forUpdate && record.authenticated) throw new Error('Signal 正常退出超时，已保留原进程，请稍后重试更新');
          record.child.kill();
          if (!await within(record.exit, this.shutdownTimeout)) throw new Error('Signal 子客户端未退出，账号目录仍在使用');
        }
      }
      await record.registration?.close();
      try {
        await this.#native(async () => {
          if (record.attached) {
            // A dead owned process has no live HWND; the helper also clears stale entries.
            await this.presenter.detach(record.id);
          }
        });
      } catch (error) {
        // Process exit is confirmed above; report cleanup failure, then release cache ownership.
        record.error ||= error.message;
      }
      record.attached = false;
      if (!record.sessionClosed) {
        try { await record.session?.close(); }
        finally { record.sessionClosed = true; }
      }
      record.connected = false;
      if (!record.error) this.records.delete(record.id);
      this.#changed(record);
    })();
    // Preserve errors for the UI, while allowing an explicit later retry to start fresh.
    record.stopTask.then(() => { record.cleaned = true; }, error => {
      record.stopTask = null;
      record.error = error.message;
      this.#changed(record);
    });
    return record.stopTask;
  }

  closeAll() {
    if (!this.closeTask) {
      this.closed = true;
      clearTimeout(this.focusTimer);
      this.closeTask = (async () => {
        const results = await Promise.allSettled([...this.records.values()].map(record => this.#stop(record)));
        if (this.cacheClearTask) results.push(...await Promise.allSettled([this.cacheClearTask]));
        results.push(...await Promise.allSettled([this.presenter?.close(), this.bridge.close()]));
        const failures = results.filter(result => result.status === 'rejected').map(result => result.reason);
        if (failures.length) throw new AggregateError(failures, 'Signal 客户端关闭失败');
      })();
      this.closeTask.catch(() => { this.closeTask = null; });
    }
    return this.closeTask;
  }
}

module.exports = { SignalClients, signalProfileDirectory };
