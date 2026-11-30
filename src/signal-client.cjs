'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { spawnSignalProcess } = require('./signal-process.cjs');
const { SignalLocalBridge } = require('./signal-bridge.cjs');
const { clearInactiveSignalCaches } = require('./signal-translation.cjs');
const PROCESS_START_TIMEOUT = 90000;
const MAX_STARTING_CLIENTS = 2;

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
    this.waitingStarts = new Map();
    this.startingClients = 0;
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
        if (record.linked) record.linkedAfterUpdate?.resolve();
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
      displaySlow: record.displaySlow === true,
      context: record.context || { conversationId: '', conversationTitle: '', conversationType: 'unknown' }
    };
  }

  openAccountIds() { return [...this.records.keys()].filter(id => this.snapshot(id).open); }

  ensureStarted(id) {
    if (this.closed) return Promise.reject(new Error('Signal 管理器已关闭'));
    if (this.pausedForUpdate) return Promise.reject(new Error('正在准备更新，Signal 暂停启动'));
    if (this.presenterError) return Promise.reject(new Error('Signal 窗口组件故障，请点击“重新启动 Signal”：' + this.presenterError.message));
    const previous = this.records.get(id);
    if (previous?.resumeOnUpdateRetry && previous.stopping && previous.child && !previous.exited)
      return Promise.reject(new Error('Signal 仍在保存账号数据，请等待原进程正常退出'));
    if (previous?.stopping) return this.#stop(previous).then(() => {
      if (this.records.get(id) === previous) this.records.delete(id);
      return this.ensureStarted(id);
    });
    if (previous) {
      const slot = this.waitingStarts.get(id);
      if (slot) {
        this.waitingStarts.delete(id);
        this.waitingStarts.set(id, slot);
      }
      return previous.startTask;
    }
    const account = this.getAccount(id);
    if (!account || account.platform !== 'signal' || account.isOff) return Promise.reject(new Error('Signal 账号未启用'));
    if (account.proxy?.enabled) return Promise.reject(new Error('Signal 子客户端暂不支持账号代理，请先关闭该账号的代理设置'));
    const profile = signalProfileDirectory(this.dataDirectory, id);
    const record = { id, profile, generation: randomUUID(), ready: deferred(), linked: null, unread: null, connected: false, attached: false, visibility: 'hidden', focused: false, stopping: false, error: '', exited: false };
    this.records.set(id, record);
    const slot = deferred();
    this.waitingStarts.set(id, slot);
    this.#scheduleStart();
    record.launchTask = slot.promise.then(() => this.#launch(record));
    record.startTask = record.launchTask.then(() => record.ready.promise).finally(() => {
      if (record.startSlot) {
        this.startingClients--;
        this.#scheduleStart();
      }
    }).then(() => this.snapshot(id)).catch(async error => {
      if (!record.stopping) record.error = error.message;
      await this.#stop(record);
      throw error;
    });
    this.#changed(record);
    return record.startTask;
  }

  #scheduleStart() {
    if (this.closed || this.pausedForUpdate || this.startingClients >= MAX_STARTING_CLIENTS || !this.waitingStarts.size) return;
    const [id, slot] = [...this.waitingStarts].at(-1);
    this.waitingStarts.delete(id);
    this.records.get(id).startSlot = true;
    this.startingClients++;
    slot.resolve();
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
      request: (payload, onGoogleWait) => {
        const session = currentSession();
        if (payload.direction === 'outgoing' && (payload.conversationId !== record.context?.conversationId || payload.conversationType !== record.context?.conversationType)) throw new Error('Signal 当前聊天已变化');
        return session.request(payload, onGoogleWait);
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
    if (!this.presenter) {
      const presenter = this.createPresenter(error => {
        if (this.presenter === presenter) this.#presenterFailure(error);
      });
      this.presenter = presenter;
    }
    // The first attach only touches this account's hidden parking window.
    // Publication to the shared foreground is a separate setPresentation call.
    record.attachTask = this.presenter.attach(id, identity);
    await record.attachTask;
    record.attached = true;
    if (record.stopping || this.records.get(id) !== record) return;
    record.connected = true;
    this.#requestDisplay(record, false).catch(error => this.#fail(record, error));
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

  async #closeGate(record) {
    if (!record.exited) {
      try {
        const state = await this.presenter.visible(record.id, false);
        if (state?.visible === true) throw new Error('Signal 窗口仍然可见');
      } catch (error) {
        if (!record.exited) throw error;
      }
    }
    record.visibility = 'hidden';
    this.#setFocus(record, false);
    if (record.connected && !record.stopping && !record.exited) {
      this.#requestDisplay(record, false).catch(error => this.#fail(record, error));
    }
  }

  #requestDisplay(record, active) {
    const pending = record.displayRequest;
    if (pending?.active === active) return pending.completion;
    clearTimeout(pending?.timer);
    const request = record.displayRequest = { active };
    if (record.displaySlow) { record.displaySlow = false; this.#changed(record); }
    if (active) {
      request.timer = setTimeout(() => {
        if (record.displayRequest === request && this.presentation === record.id && !record.stopping) {
          record.displaySlow = true;
          this.#changed(record);
        }
      }, 5000);
      request.timer.unref();
    }
    request.completion = record.registration.present(active).finally(() => {
      clearTimeout(request.timer);
      if (record.displayRequest !== request) return;
      record.displayRequest = null;
      if (record.displaySlow) { record.displaySlow = false; this.#changed(record); }
    });
    return request.completion;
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
        if (revision === this.presentationRevision && record.id === id && record.connected && !record.stopping) continue;
        // A confirmed closed host gate excludes even a delayed child show. If
        // isolation fails, reject the switch rather than exposing another tab.
        await this.#closeGate(record);
      }
      const record = this.records.get(id);
      const current = () => revision === this.presentationRevision && record?.connected && record.attached && !record.stopping && this.records.get(id) === record;
      if (!current()) return;
      const windowState = await this.presenter.bounds(id, bounds);
      if (!current()) return;
      if (record.visibility !== 'visible' || windowState?.containerVisible === false ||
          windowState?.visible === false && !record.displayRequest?.active) {
        record.visibility = 'unconfirmed';
        await this.presenter.visible(id, true);
        if (!current()) {
          await this.#closeGate(record);
          return;
        }
        record.visibility = 'visible';
        const reply = this.#requestDisplay(record, true);
        const request = record.displayRequest;
        request.wantFocus = focus;
        // Keep only native gate operations in the shared queue. A lost client
        // response belongs to this caller and is superseded by the next hide.
        const completion = reply.then(accepted => {
          if (accepted === false || !current() || !request.wantFocus) return;
          return this.#native(async () => {
            if (!current() || record.visibility !== 'visible') return;
            await this.presenter.focus(id);
            await this.#readFocus();
          });
        }, error => {
          this.#fail(record, error);
          throw error;
        });
        return { completion };
      }
      if (record.displayRequest?.active) {
        record.displayRequest.wantFocus ||= focus;
        return;
      }
      if (focus) {
        await this.presenter.focus(id);
        await this.#readFocus();
      }
    }).then(result => result?.completion);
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
    if (this.pausedForUpdate) this.pausedForUpdate = this.pausedForUpdate.filter(saved => saved !== id);
    const record = this.records.get(id);
    if (record) {
      record.resumeOnUpdateRetry = false;
      record.closedByUser = true;
    }
    return record ? this.#stop(record) : Promise.resolve();
  }

  async pauseForUpdate({ component = false } = {}) {
    const records = [...this.records.values()];
    // Include launches that have allocated a record but do not yet have a PID.
    const reopen = records.filter(record => !record.stopping || record.resumeOnUpdateRetry);
    this.pausedForUpdate = reopen.map(record => record.id);
    this.linkedBeforeUpdate = new Set(reopen.filter(record => record.linked === true).map(record => record.id));
    // Let cold clients finish opening their databases before requesting a
    // graceful exit. Queued clients have never touched their profiles.
    if (component) {
      await Promise.all(reopen.filter(record => record.startSlot && !record.connected && !record.stopping)
        .map(record => record.startTask));
      for (const record of reopen) record.resumeOnUpdateRetry = true;
    }
    const results = await Promise.allSettled(records.map(record => this.#stop(record, { forUpdate: true })));
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw new Error('Signal 退出准备失败：' + failure.reason.message, { cause: failure.reason });
    if (component) await this.#native(async () => {
      clearTimeout(this.focusTimer);
      this.focusTimer = null;
      if (this.presenter) await this.presenter.retireAfterClientsExit();
      this.presenter = null;
      this.presenterError = null;
    });
  }

  async resumeAfterUpdate(stillEnabled, { verifyLinked = false } = {}) {
    const ids = this.pausedForUpdate || [];
    const linked = this.linkedBeforeUpdate;
    this.pausedForUpdate = null;
    this.linkedBeforeUpdate = null;
    this.#scheduleStart();
    if (this.closed) return;
    const restart = ids.filter(id => {
      if (!stillEnabled(id)) return false;
      const record = this.records.get(id);
      if (!record?.child || record.exited) return true;
      // The component switch was cancelled. A client that missed the
      // graceful-exit deadline can still finish saving later.
      if (record.resumeOnUpdateRetry && record.stopping && !record.resumeOnExit) {
        record.resumeOnExit = record.exit.then(() => {
          if (!this.closed && !this.pausedForUpdate && !record.closedByUser &&
              this.records.get(id) === record && stillEnabled(id))
            return this.ensureStarted(id);
        }).catch(error => {
          if (this.records.get(id) === record) { record.error = error.message; this.#changed(record); }
        });
      }
      return false;
    });
    const results = await Promise.allSettled(restart.map(async id => {
      const starting = this.ensureStarted(id);
      const initial = this.records.get(id);
      try { await starting; }
      catch (error) {
        if (initial?.closedByUser || !stillEnabled(id)) return;
        throw error;
      }
      const record = this.records.get(id);
      if (!verifyLinked || !linked?.has(id) || !record || record.closedByUser || record.linked) return;
      if (record.stopping) throw new Error(record.error || 'Signal 账号在确认登录前已退出');
      record.linkedAfterUpdate = deferred();
      try {
        await within(record.linkedAfterUpdate.promise, this.startupTimeout);
        if (!record.linked && !record.closedByUser && stillEnabled(id))
          throw new Error('未确认账号「' + (this.getAccount(id)?.name || id) + '」已恢复登录');
      } finally { delete record.linkedAfterUpdate; }
    }));
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw new Error('Signal 重新打开失败：' + failure.reason.message, { cause: failure.reason });
  }

  #stop(record, { forUpdate = false } = {}) {
    if (record.stopTask) return record.stopTask;
    record.stopping = true;
    record.linkedAfterUpdate?.resolve();
    const slot = this.waitingStarts.get(record.id);
    if (slot) {
      this.waitingStarts.delete(record.id);
      slot.reject(new Error('Signal 启动已取消'));
    }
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
      // A stop can race a cold attach. Retire the owned client first so its
      // HWND can no longer hold up the attach, then collect its native gate.
      if (record.attachTask) {
        try { await this.presenter.joinAfterClientExit(record.id, record.attachTask); }
        catch (error) { record.error ||= error.message; }
      }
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
