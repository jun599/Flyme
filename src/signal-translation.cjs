'use strict';

const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { TranslationCache } = require('./translation-cache.cjs');
const { incomingAction, incomingPriority, prohibitsChinese, translationAccess } = require('./renderer/translation-policy.js');

const ACTIVE_CACHE_FILES = new Set();
const REQUEST_FIELDS = ['requestId', 'revision', 'direction', 'conversationId', 'conversationType', 'text'];
const INCOMING_FIELDS = [...REQUEST_FIELDS, 'messageId', 'sentAt', 'isSelf', 'ephemeral'];

function cacheFileKey(file) { return process.platform === 'win32' ? file.toLowerCase() : file; }

function assertCachePath(file) {
  for (const [target, directory] of [[path.dirname(file), true], [file, false], [file + '.tmp', false]]) {
    let stat;
    try { stat = fs.lstatSync(target); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink > 1)) {
      throw new Error('Signal 译文缓存路径含链接或异常文件，未读取或覆盖');
    }
  }
}

async function clearInactiveSignalCaches(directory) {
  const resolved = path.resolve(directory);
  assertCachePath(path.join(resolved, 'signal-translation-inspection.json'));
  if (!fs.existsSync(resolved)) return;
  const files = fs.readdirSync(resolved).filter(name => /^signal-translation-[a-f0-9]{64}\.json$/.test(name)).map(name => path.join(resolved, name));
  for (const file of files) assertCachePath(file);
  await Promise.all(files.filter(file => !ACTIVE_CACHE_FILES.has(cacheFileKey(file))).map(async file => {
    // Clearing also repairs a malformed disposable cache, without parsing its old content.
    const cache = new TranslationCache(null);
    cache.file = file;
    try { await cache.clearAsync(); } finally { await cache.close(); }
  }));
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function checkId(value, label, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value)) {
    throw new Error('Signal ' + label + '标识无效');
  }
}

function checkConversationId(value) {
  checkId(value, '会话', 2000);
  if (['__proto__', 'constructor', 'prototype'].includes(value.trim())) {
    throw new Error('Signal 会话标识无效');
  }
}

function checkPayload(payload, revision) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Signal 翻译请求格式无效');
  }
  const { requestId, direction, conversationId, conversationType, text, messageId, sentAt, isSelf } = payload;
  if (direction !== 'incoming' && direction !== 'outgoing') throw new Error('Signal 翻译方向无效');
  const fields = direction === 'incoming' ? INCOMING_FIELDS : REQUEST_FIELDS;
  if (Object.keys(payload).some(key => !fields.includes(key))) throw new Error('Signal 翻译请求含未经授权的字段');
  if (payload.revision !== revision) throw new Error('Signal 翻译配置已变化');
  checkId(requestId, '请求', 160);
  checkConversationId(conversationId);
  if (conversationType !== 'private' && conversationType !== 'group') throw new Error('Signal 会话类型未确认');
  if (typeof text !== 'string' || !text.trim() || text.length > 12000) {
    throw new Error('Signal 翻译正文必须为 1–12000 字');
  }
  if (direction === 'incoming') {
    if (Object.hasOwn(payload, 'ephemeral') && (payload.ephemeral !== true || conversationType !== 'group')) {
      throw new Error('Signal 临时译文仅适用于自动消失的群消息');
    }
    checkId(messageId, '消息', 2000);
    if (!Number.isSafeInteger(sentAt) || sentAt <= 0 || typeof isSelf !== 'boolean') {
      throw new Error('Signal 消息时间或方向无效');
    }
  }
}

function checkedResult(text, revision, cached) {
  if (typeof text !== 'string' || !text.trim() || text.length > 100000) {
    throw new Error('Signal 翻译服务未返回有效文本');
  }
  return { text, revision, cached };
}

function incomingResult(source, result) {
  return source.trim() === result.text.trim()
    ? { skipped: true, reason: 'unchanged', revision: result.revision }
    : result;
}

function nonLinguisticText(text) {
  const value = text.trim();
  return !/\p{L}/u.test(value) || value.split(/\s+/u).every(part =>
    /^https?:\/\/\S+$/i.test(part) || /^[\w.%+-]+@[\w.-]+\.[a-z]{2,}$/i.test(part));
}

class SignalTranslationSession {
  #revision = 1;
  #historyBoundary = new Date().setHours(0, 0, 0, 0);
  #conversationId = '';
  #conversationOpenedAt = 0;
  #pending = new Map();
  #cache;
  #cacheFileKey;
  #clearTask = null;
  #closeTask = null;
  #closed = false;

  constructor({ accountId, queue, cacheDirectory, getTranslation, getServiceIdentity, getSettings, isSelected, translate, onCacheState }) {
    checkId(accountId, '账号', 100);
    const file = path.resolve(cacheDirectory, 'signal-translation-' + digest(accountId) + '.json');
    this.#cacheFileKey = cacheFileKey(file);
    if (ACTIVE_CACHE_FILES.has(this.#cacheFileKey)) throw new Error('Signal 账号译文缓存正在使用');
    assertCachePath(file);
    this.#cache = new TranslationCache(file, null, { onState: onCacheState });
    ACTIVE_CACHE_FILES.add(this.#cacheFileKey);
    Object.assign(this, { accountId, queue, getTranslation, getServiceIdentity, getSettings, isSelected, translate });
  }

  configuration(conversationId) {
    this.#assertOpen();
    checkConversationId(conversationId);
    const { incoming, outgoing, group, prohibitChinese, from, to, outgoingTo, fontColor, fontSize } = this.getTranslation(conversationId);
    return {
      revision: this.#revision,
      translation: { incoming, outgoing, group, prohibitChinese, from, to, outgoingTo, fontColor, fontSize },
      historyTranslation: this.getSettings().historyTranslation === true
    };
  }

  get revision() { return this.#revision; }

  async request(payload, onGoogleWait) {
    this.#assertOpen();
    checkPayload(payload, this.#revision);
    if (this.#clearTask) throw new Error('Signal 译文缓存正在清除');
    const { requestId, direction, revision, conversationId, conversationType, text } = payload;
    if (this.#pending.has(requestId)) throw new Error('Signal 翻译请求已存在');
    const task = { direction, revision, controller: new AbortController() };
    this.#assertCurrent(task);
    const translation = this.getTranslation(conversationId);
    const access = translationAccess(translation, conversationType);
    // Display translations of native sent messages run in the receiving queue,
    // but their source is the configured sending language, not the peer's
    // incoming source language. Draft previews never populate this cache.
    const from = direction === 'incoming' ? (payload.isSelf ? translation.outgoingTo : translation.from) : translation.to;
    const to = direction === 'incoming' ? translation.to : translation.outgoingTo;
    if (direction === 'outgoing' && !access.outgoing) {
      if (prohibitsChinese(translation, text)) throw new Error('原文含汉字，已阻止发送');
      return { skipped: true, reason: access.groupAllowed ? 'outgoing-disabled' : 'group-disabled', revision };
    }
    let cacheKey, priority;
    if (direction === 'incoming') {
      const prepared = this.#prepareIncoming(payload, access, from, to);
      if (prepared.response) return prepared.response;
      ({ cacheKey, priority } = prepared);
    }
    this.#pending.set(requestId, task);
    try {
      const response = await this.queue.run(this, direction, async signal => {
        this.#assertCurrent(task);
        // A preceding request may populate the cache while this message waits.
        if (cacheKey !== undefined) {
          const cached = this.#cache.get(from, to, cacheKey);
          if (cached !== undefined) return checkedResult(cached, revision, true);
        }
        const input = Object.defineProperty({ text, from, to }, 'signal', { value: signal });
        if (onGoogleWait) Object.defineProperty(input, 'onGoogleWait', { value: onGoogleWait });
        if(direction==='incoming')Object.defineProperty(input,'googlePriority',{value:()=>{
          if(priority==='new'&&this.isSelected()&&this.#conversationId===conversationId)return 0;
          return priority==='new'?2:3;
        }});
        const result = await this.translate(input, { conversationId });
        this.#assertCurrent(task);
        const translated = checkedResult(result?.text, revision, false);
        if (direction === 'outgoing' && prohibitsChinese(translation, translated.text)) {
          throw new Error('译文仍含汉字，已阻止发送');
        }
        // Publish before releasing the queue slot, so the next queued copy can
        // reuse this accepted result. Persistence remains independently buffered.
        if (cacheKey !== undefined) this.#cache.remember(from, to, cacheKey, translated.text);
        return translated;
      }, { signal: task.controller.signal, priority });
      this.#assertCurrent(task);
      return direction === 'incoming' ? incomingResult(text, response) : response;
    } finally {
      this.#pending.delete(requestId);
    }
  }

  #prepareIncoming(payload, access, from, to) {
    const { revision, conversationId, text, sentAt, isSelf } = payload;
    const skipped = reason => ({ response: { skipped: true, reason, revision } });
    if (!access.incoming) return skipped(access.groupAllowed ? 'incoming-disabled' : 'group-disabled');
    if (nonLinguisticText(text)) return skipped('non-linguistic-text');
    if (from !== 'auto' && from.toLowerCase() === to.toLowerCase()) return skipped('same-language');
    const settings = this.getSettings();
    let cacheKey, cached;
    if (!payload.ephemeral) {
      const service = this.getServiceIdentity(conversationId);
      if (typeof service !== 'string' || !service) throw new Error('Signal 翻译服务标识无效');
      cacheKey = digest(JSON.stringify(['signal-v1', this.accountId, conversationId, service, settings.removeEndpoint === true, text]));
      cached = this.#cache.get(from, to, cacheKey);
    }
    const age = { old: sentAt < this.#historyBoundary, unknown: false };
    const action = incomingAction({ access, cached: cached !== undefined, self: isSelf, pauseSelf: true, age, history: settings.historyTranslation === true });
    if (action === 'cached') return { response: incomingResult(text, checkedResult(cached, revision, true)) };
    if (action === 'manual-self') return skipped('own-message');
    if (action === 'manual-history') return skipped('history-disabled');
    // Opening a conversation mounts its backlog too. Only peer messages sent
    // after opening this conversation use the live-arrival queue.
    const newArrival = !isSelf && conversationId === this.#conversationId && sentAt > this.#conversationOpenedAt && sentAt <= Date.now();
    return { cacheKey, priority: incomingPriority(false, age, newArrival) };
  }

  cancel(requestId) {
    checkId(requestId, '请求', 160);
    const task = this.#pending.get(requestId);
    if (!task || task.controller.signal.aborted) return false;
    task.controller.abort(new Error('Signal 翻译请求已取消'));
    return true;
  }

  configure() {
    this.#assertOpen();
    this.#revision++;
    this.#cancelPending('Signal 翻译配置已变化，旧翻译已取消');
    return this.#revision;
  }

  deactivate() {
    this.#cancelPending('已切换 Signal 账号，发送翻译已取消', 'outgoing');
  }

  changeConversation(id) {
    if (this.#conversationId === id) return;
    this.#conversationId = id;
    this.#conversationOpenedAt = Date.now();
    this.deactivate();
  }

  clearCache() {
    this.#assertOpen();
    if (!this.#clearTask) {
      const task = this.#cache.clearAsync();
      this.#clearTask = task;
      const release = () => { this.#clearTask = null; };
      task.then(release, release);
      this.#cancelPending('Signal 译文缓存已清除，旧翻译已取消');
    }
    return this.#clearTask;
  }

  close() {
    if (!this.#closeTask) {
      this.#closed = true;
      this.#cancelPending('Signal 翻译连接已关闭');
      this.#closeTask = this.#cache.close().finally(() => ACTIVE_CACHE_FILES.delete(this.#cacheFileKey));
    }
    return this.#closeTask;
  }

  #assertOpen() {
    if (this.#closed) throw new Error('Signal 翻译连接已关闭');
  }

  #assertCurrent(task) {
    task.controller.signal.throwIfAborted();
    this.#assertOpen();
    if (task.revision !== this.#revision) throw new Error('Signal 翻译配置已变化');
    if (task.direction === 'outgoing' && !this.isSelected()) throw new Error('请先选中该 Signal 账号');
  }

  #cancelPending(reason, direction) {
    this.queue.cancel(this, reason, direction);
    for (const task of this.#pending.values()) {
      if (!direction || task.direction === direction) task.controller.abort(new Error(reason));
    }
  }
}

module.exports = { SignalTranslationSession, clearInactiveSignalCaches };
