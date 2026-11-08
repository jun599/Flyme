'use strict';
// Self-authored verification functions retained for isolated regression tests.
// Inert source fixture: no imports, CDP connection, live entry point or invocation.
// The test harness supplies every browser, file and timing capability.

function ordinaryPage(input) {
  const own = (object, key) => object && (typeof object === 'object' || typeof object === 'function') ? Object.getOwnPropertyDescriptor(object, key)?.value : undefined;
  const addon = window[Symbol.for('free.rebuild.whatsapp.native-pins.v1')];
  const loader = own(window, 'require');
  let bridge = null, flatList = null, collection = null;
  try { if (typeof loader === 'function') { bridge = loader('WAWebChatPinBridge'); flatList = loader('WAWebFlatList.react'); collection = loader('WAWebChatCollection')?.ChatCollection; } } catch { /* Rollback must work before native modules are ready. */ }
  const nativeReady = () => {
    const patches = addon?.patches;
    return addon?.enabled === true && !addon.error && Array.isArray(patches) && patches.length === 3 && patches.every(patch => own(patch.holder, patch.key) === patch.wrapper) && bridge?.getPinLimit() === Infinity && own(flatList, 'FlatList') === patches[0].wrapper;
  };
  const pinRaw = () => localStorage.getItem('hg-pin-chat');
  const widthRaw = () => localStorage.getItem('hg-drag-position');
  const parsePins = value => {
    const parsed = value ? JSON.parse(value) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.values(parsed).some(value => !Number.isFinite(value) || value <= 0)) throw Error('pin-map-shape');
    return parsed;
  };
  const emptyDraft = () => ![...document.querySelectorAll('#main footer [contenteditable="true"]')].some(element => !!element.innerText.trim());
  const identity = chat => {
    const wid = own(chat, '__x_id');
    const serialized = own(wid, '_serialized'), user = own(wid, 'user'), server = own(wid, 'server');
    if (!['lid', 'c.us', 's.whatsapp.net'].includes(server) || typeof user !== 'string' || typeof serialized !== 'string' || serialized !== `${user}@${server}`) return null;
    const key = chat.contact?.phoneNumber?.user || user;
    return typeof key === 'string' && key ? { serialized, user, key, chat } : null;
  };
  const chatFrom = element => {
    const names = Object.getOwnPropertyNames(element);
    const props = own(element, names.find(name => name.startsWith('__reactProps$')));
    const direct = identity(own(props, 'chat'));
    if (direct) return direct;
    let fiber = own(element, names.find(name => name.startsWith('__reactFiber$')));
    for (let depth = 0; fiber && depth < 25; depth++, fiber = own(fiber, 'return')) {
      const found = identity(own(own(fiber, 'memoizedProps'), 'chat'));
      if (found) return found;
    }
    return null;
  };
  const namePeerMatches = (element, serialized) => element?.parentElement?.querySelector('input.lw-mark-ipt[data-uid]')?.getAttribute('data-uid') === serialized.replace(/@s\.whatsapp\.net$/, '@c.us');
  const pane = document.querySelector('#pane-side');
  const visibleRows = () => {
    if (!pane) return [];
    const viewport = pane.getBoundingClientRect(), seen = new Set(), rows = [];
    for (const element of pane.querySelectorAll('[aria-selected]')) {
      const rect = element.getBoundingClientRect();
      if (!element.isConnected || !rect.width || !rect.height || rect.bottom <= viewport.top || rect.top >= viewport.bottom || element.closest('[hidden],[aria-hidden="true"]')) continue;
      const model = chatFrom(element);
      if (!model || seen.has(model.serialized)) continue;
      seen.add(model.serialized); rows.push({ ...model, element, top: rect.top });
    }
    return rows.sort((left, right) => left.top - right.top);
  };
  const eligibleRows = (rows, pins) => rows.filter(row => row.chat.pin === 0 && !Object.hasOwn(pins, row.key) && !Object.hasOwn(pins, row.user));
  const rowDiagnostic = rows => {
    const pins = parsePins(pinRaw()), candidates = eligibleRows(rows, pins);
    const targetModels = input.target && Array.isArray(collection?._models) ? collection._models.map(identity).filter(model => model?.serialized === input.target) : [];
    const targetModel = targetModels.length === 1 ? targetModels[0] : null;
    return {
      scrollTop: pane?.scrollTop ?? null, clientHeight: pane?.clientHeight ?? null, scrollHeight: pane?.scrollHeight ?? null,
      atEnd: !!pane && pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 1,
      domAriaRowCount: pane?.querySelectorAll('[aria-selected]').length ?? 0,
      visiblePrivateRowCount: rows.length, eligibleCandidateCount: candidates.length,
      targetMatchCount: rows.filter(row => row.serialized === input.target).length,
      eligibleTargetMatchCount: candidates.filter(row => row.serialized === input.target).length,
      localPinCount: Object.keys(pins).length,
      collectionTargetCount: targetModels.length,
      collectionTargetPinState: !targetModel ? 'absent' : targetModel.chat.pin === 0 ? 'zero' : typeof targetModel.chat.pin === 'number' && targetModel.chat.pin > 0 ? 'positive' : 'other',
      targetLocalMapPresent: !!targetModel && (Object.hasOwn(pins, targetModel.key) || Object.hasOwn(pins, targetModel.user)),
      // Transient inputs for the Node caller's whitelisted hash formatter only.
      // They must never be copied or spread into report objects.
      fingerprintInputs: candidates.map(row => row.serialized)
    };
  };
  const layout = () => {
    const side = document.querySelector('#side'), parent = side?.parentElement, drawer = parent?.previousElementSibling?.firstElementChild;
    if (!side?.isConnected || !parent?.isConnected || drawer?.getAttribute('data-testid') !== 'drawer-left') return null;
    return { side, parent, drawer };
  };
  const backup = () => {
    const raw = localStorage.getItem(input.backupKey);
    if (!raw) return null;
    const record = JSON.parse(raw);
    if (record.version !== 1 || record.scope !== input.scope) throw Error('backup-scope');
    return record;
  };
  const restoreValue = (key, value) => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); };
  switch (input.operation) {
    case 'guard': return { nativeReady: nativeReady(), emptyDraft: emptyDraft(), hasSide: !!layout(), hasPane: !!pane, gripCount: document.querySelectorAll('.hg-drag-cloumn').length, backupPresent: localStorage.getItem(input.backupKey) !== null };
    case 'start-backup': {
      if ((!input.dividerOnly && !nativeReady()) || !emptyDraft() || !layout() || localStorage.getItem(input.backupKey) !== null) throw Error('backup-precondition');
      const current = layout();
      const record = { version: 1, scope: input.scope, pin: pinRaw(), width: widthRaw(), expectedPin: pinRaw(), expectedWidth: widthRaw(), parentStyle: current.parent.getAttribute('style'), drawerStyle: current.drawer.getAttribute('style'), scrollTop: pane.scrollTop };
      let originalPinCount = null;
      try { originalPinCount = Object.keys(parsePins(record.pin)).length; } catch (error) { if (!input.dividerOnly) throw error; }
      // The exact originals stay only in this browser partition, never a report.
      localStorage.setItem(input.backupKey, JSON.stringify(record));
      return { originalPinCount, originalPinDigestInput: record.pin, scrollTop: record.scrollTop };
    }
    case 'candidates': {
      const pins = parsePins(pinRaw());
      return eligibleRows(visibleRows(), pins).map(row => ({ serialized: row.serialized, key: row.key }));
    }
    case 'row-diagnostic': return rowDiagnostic(visibleRows());
    case 'settle-rows': return (async () => {
      const started = performance.now(); let previous = '', stable = 0, observations = 0, mountedRowCount = 0;
      while (performance.now() - started < 3000) {
        // Scrolling changes scrollTop synchronously, but React's virtual rows
        // can still represent the preceding viewport. Wait for real paint and
        // non-empty mounted rows, rather than treating scrollTop as readiness.
        await new Promise(resolve => {
          let completed = false;
          const finish = () => { if (!completed) { completed = true; clearTimeout(timer); resolve(); } };
          const timer = setTimeout(finish, 100);
          if (typeof requestAnimationFrame === 'function') requestAnimationFrame(finish);
        });
        const viewport = pane?.getBoundingClientRect(), bounds = [];
        if (viewport) for (const element of pane.querySelectorAll('[aria-selected]')) {
          const rect = element.getBoundingClientRect();
          if (element.isConnected && rect.width > 0 && rect.height > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom && !element.closest('[hidden],[aria-hidden="true"]')) bounds.push([Math.round(rect.top * 10), Math.round(rect.bottom * 10)]);
        }
        const rows = visibleRows(); mountedRowCount = bounds.length; observations++;
        const signature = JSON.stringify([pane?.scrollTop, pane?.scrollHeight, bounds, rows.map(row => row.serialized)]);
        stable = mountedRowCount > 0 && signature === previous ? stable + 1 : 0; previous = signature;
        if (observations >= 3 && stable >= 2) return { ...rowDiagnostic(rows), settled: true, observations, mountedRowCount, elapsedMs: Math.round(performance.now() - started) };
      }
      return { ...rowDiagnostic(visibleRows()), settled: false, observations, mountedRowCount, elapsedMs: Math.round(performance.now() - started) };
    })();
    case 'mark-row': {
      const rows = visibleRows(), row = rows.find(row => row.serialized === input.target);
      const diagnostic = rowDiagnostic(rows);
      if (!row) return { ...diagnostic, found: false, marked: false };
      // The real ordinary view's remark input isolates pointer events. Root has
      // verified that the visible Name span forwards the native context menu.
      const names = [...row.element.querySelectorAll('.lw-mark-wrap > span:not([hidden])')].filter(element => {
        const rect = element.getBoundingClientRect();
        return element.isConnected && rect.width > 0 && rect.height > 0 && !element.closest('[hidden],[aria-hidden="true"]');
      });
      if (names.length !== 1) return { ...diagnostic, found: true, marked: false, peerMatches: false, nameCount: names.length };
      const peerMatches = namePeerMatches(names[0], row.serialized), wasMarked = names[0].getAttribute('data-free-ordinary-pin-target') === input.marker;
      if (!peerMatches) return { ...diagnostic, found: true, marked: false, peerMatches: false, wasMarked, nameCount: 1 };
      names[0].setAttribute('data-free-ordinary-pin-target', input.marker);
      return { ...diagnostic, found: true, marked: true, peerMatches: true, wasMarked, visibleIndex: rows.indexOf(row), nameCount: 1 };
    }
    case 'clear-row-marker': {
      for (const [attribute, marker] of [['data-free-ordinary-pin-target', input.marker], ['data-free-ordinary-pin-context', input.contextMarker], ['data-free-ordinary-pin-menu', input.menuMarker]]) {
        for (const element of document.querySelectorAll(`[${attribute}]`)) if (!marker || element.getAttribute(attribute) === marker) element.removeAttribute(attribute);
      }
      return true;
    }
    case 'mark-context-button': {
      const row = visibleRows().find(row => row.serialized === input.target), marked = document.querySelector(`[data-free-ordinary-pin-target="${input.marker}"]`);
      if (!row || row.key !== input.key || !marked || !row.element.contains(marked) || !namePeerMatches(marked, row.serialized)) return { peerMatches: false, buttonCount: 0, marked: false };
      const buttons = [...row.element.querySelectorAll('button[data-testid="context-btn"]')].filter(element => {
        const rect = element.getBoundingClientRect();
        return element.isConnected && rect.width > 0 && rect.height > 0 && !element.closest('[hidden],[aria-hidden="true"]');
      });
      if (buttons.length !== 1) return { peerMatches: true, buttonCount: buttons.length, marked: false };
      buttons[0].setAttribute('data-free-ordinary-pin-context', input.contextMarker);
      return { peerMatches: true, buttonCount: 1, marked: true };
    }
    case 'mark-pin-menu-item': {
      const labels = input.pinning ? ['置顶聊天', 'Pin chat'] : ['取消置顶聊天', 'Unpin chat'];
      const matches = [], matchedLabels = new Set(); let visibleMenuitemCount = 0;
      for (const item of document.querySelectorAll('[role="menuitem"]')) {
        const rect = item.getBoundingClientRect();
        if (!item.isConnected || !rect.width || !rect.height || item.closest('[hidden],[aria-hidden="true"]')) continue;
        visibleMenuitemCount++;
        if (item.tagName !== 'BUTTON') continue;
        const leafLabels = [...item.querySelectorAll('span')].filter(span => span.children.length === 0).map(span => span.textContent.trim()).filter(text => labels.includes(text));
        if (leafLabels.length) { matches.push(item); for (const label of leafLabels) matchedLabels.add(label); }
      }
      if (matches.length === 1) matches[0].setAttribute('data-free-ordinary-pin-menu', input.menuMarker);
      // No other menu text is retained, including keyboard shortcut strings.
      return { visibleMenuitemCount, matchCount: matches.length, labels: [...matchedLabels] };
    }
    case 'scroll': {
      if (!pane) return null;
      if (typeof input.top === 'number') pane.scrollTop = input.top;
      else pane.scrollTop += Math.max(100, pane.clientHeight * 0.75);
      return { top: pane.scrollTop, clientHeight: pane.clientHeight, scrollHeight: pane.scrollHeight, atEnd: pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 1 };
    }
    case 'target-guard': {
      const row = visibleRows().find(row => row.serialized === input.target), pins = parsePins(pinRaw());
      if (!nativeReady() || !emptyDraft() || !row || row.key !== input.key) return false;
      const marked = input.marker ? document.querySelector(`[data-free-ordinary-pin-target="${input.marker}"]`) : null;
      if (!marked || !row.element.contains(marked) || !namePeerMatches(marked, row.serialized)) return false;
      if (input.contextMarker) {
        const contextButton = document.querySelector(`[data-free-ordinary-pin-context="${input.contextMarker}"]`);
        if (!contextButton?.isConnected || contextButton.getAttribute('data-testid') !== 'context-btn' || !row.element.contains(contextButton)) return false;
      }
      if (input.pinning) return row.chat.pin === 0 && !Object.hasOwn(pins, row.key) && !Object.hasOwn(pins, row.user);
      return Object.hasOwn(pins, row.key) && addon.pins[row.key] === pins[row.key];
    }
    case 'map-check': {
      const pins = parsePins(pinRaw()), previous = parsePins(input.before), nextKeys = Object.keys(pins), previousKeys = Object.keys(previous);
      const expected = new Set(previousKeys); if (input.pinning) expected.add(input.key); else expected.delete(input.key);
      const changedOnlyTarget = expected.size === nextKeys.length && nextKeys.every(key => expected.has(key) && (key === input.key || pins[key] === previous[key]));
      const hasTarget = Object.hasOwn(pins, input.key);
      const row = visibleRows().find(row => row.serialized === input.target);
      const chat = row?.chat || (Array.isArray(collection?._models) ? collection._models.find(chat => identity(chat)?.serialized === input.target) : null);
      return { ok: changedOnlyTarget && hasTarget === input.pinning, raw: pinRaw(), pinCount: nextKeys.length, cancelledModelZero: input.pinning || chat?.pin === 0 };
    }
    case 'pin-raw': return pinRaw();
    case 'update-backup': {
      const record = backup(); if (!record) throw Error('backup-missing');
      record.expectedPin = pinRaw(); record.expectedWidth = widthRaw(); localStorage.setItem(input.backupKey, JSON.stringify(record)); return true;
    }
    case 'pin-proof': {
      const pins = parsePins(pinRaw()), targets = new Set(input.targets), rows = visibleRows(), targetRows = rows.filter(row => targets.has(row.key));
      const applied = addon?.changedPins instanceof Map ? [...addon.changedPins].filter(([chat, change]) => { const model = identity(chat); return model && targets.has(model.key) && change.applied === pins[model.key] && chat.pin === change.applied; }).length : 0;
      const prefix = rows.slice(0, input.targets.length);
      let fiber = own(pane, Object.getOwnPropertyNames(pane).find(name => name.startsWith('__reactFiber$'))), nativeListFiberUsesWrapper = false;
      for (let depth = 0; fiber && depth < 35; depth++, fiber = own(fiber, 'return')) if (own(fiber, 'type') === addon?.patches?.[0]?.wrapper) nativeListFiberUsesWrapper = true;
      return { nativeReady: nativeReady(), wrapperAppliedTargetCount: applied, targetVisibleCount: targetRows.length, visiblePrefixIsExactlyTargets: prefix.length === targets.size && prefix.every(row => targets.has(row.key)), nativeListFiberUsesWrapper, localPinCount: Object.keys(pins).length };
    }
    case 'drag-info': {
      const current = layout(), grip = document.querySelector('.hg-drag-cloumn'); if (!current || !grip) return null;
      const rect = current.parent.getBoundingClientRect(), gripRect = grip.getBoundingClientRect();
      const nextWidth = rect.width + 48 < innerWidth - rect.left - 260 ? rect.width + 48 : rect.width - 48;
      if (nextWidth < 160) return null;
      return { startX: gripRect.left + gripRect.width / 2, y: gripRect.top + Math.min(gripRect.height / 2, 200), targetX: rect.left + nextWidth - 6, expectedWidth: nextWidth };
    }
    case 'width-proof': {
      const current = layout(); if (!current) return null;
      return { raw: widthRaw(), sameFlex: current.parent.style.flex === current.drawer.style.flex, parentBasis: current.parent.style.flexBasis, drawerBasis: current.drawer.style.flexBasis, parentWidth: current.parent.getBoundingClientRect().width };
    }
    case 'restore-storage': {
      const record = backup(); if (!record) return { backupMissing: true };
      if (pinRaw() !== record.expectedPin || widthRaw() !== record.expectedWidth) return { concurrentChange: true };
      restoreValue('hg-pin-chat', record.pin); restoreValue('hg-drag-position', record.width);
      const current = layout();
      if (current) {
        if (record.parentStyle === null) current.parent.removeAttribute('style'); else current.parent.setAttribute('style', record.parentStyle);
        if (record.drawerStyle === null) current.drawer.removeAttribute('style'); else current.drawer.setAttribute('style', record.drawerStyle);
      }
      record.expectedPin = record.pin; record.expectedWidth = record.width; localStorage.setItem(input.backupKey, JSON.stringify(record));
      return { exactPinRestored: pinRaw() === record.pin, exactWidthRestored: widthRaw() === record.width, emptyDraft: emptyDraft() };
    }
    case 'finish-restore': {
      const record = backup(); if (!record) return false;
      if (pinRaw() !== record.pin || widthRaw() !== record.width) return false;
      if (pane) pane.scrollTop = record.scrollTop;
      localStorage.removeItem(input.backupKey); return true;
    }
    default: throw Error('unknown-operation');
  }
}

// END ordinary-page

function safeRowTrace(value) {
  // Deliberate whitelist: never spread the browser result containing transient
  // fingerprint inputs into report data.
  return {
    scrollTop: value.scrollTop ?? null, clientHeight: value.clientHeight ?? null, scrollHeight: value.scrollHeight ?? null,
    atEnd: value.atEnd === true,
    domAriaRowCount: value.domAriaRowCount ?? null, visiblePrivateRowCount: value.visiblePrivateRowCount ?? null,
    eligibleCandidateCount: value.eligibleCandidateCount ?? null, targetMatchCount: value.targetMatchCount ?? null,
    eligibleTargetMatchCount: value.eligibleTargetMatchCount ?? null, localPinCount: value.localPinCount ?? null,
    collectionTargetCount: value.collectionTargetCount ?? null, collectionTargetPinState: value.collectionTargetPinState ?? null, targetLocalMapPresent: value.targetLocalMapPresent === true,
    candidateHashes: (value.fingerprintInputs || []).map(targetHash),
    found: value.found === true, marked: value.marked === true, peerMatches: value.peerMatches === true, wasMarked: value.wasMarked === true, visibleIndex: value.visibleIndex ?? null, nameCount: value.nameCount ?? null
  };
}
async function settleRows() {
  const value = await inspect('settle-rows');
  const trace = { ...safeRowTrace(value), settled: value.settled === true, observations: value.observations, mountedRowCount: value.mountedRowCount, elapsedMs: value.elapsedMs };
  requireCheck(trace.settled, 'virtual-list-rows-not-settled'); return trace;
}
function beginAction(step, kind, target) {
  const action = { sequence: ++report.diagnostics.actionAttempts, step, kind, targetHash: targetHash(target.serialized), stage: 'guard', attempted: true, completed: false, nativeMenuClickAttempted: false, nativeMenuClickResolved: false, localMapChangeObserved: false };
  report.diagnostics.actions.push(action); return action;
}
function actionFailure(action, error) { action.failureCode = error instanceof CheckFailure ? error.code : 'verification-runtime-error'; }
async function collectCandidates() {
  const selected = [], seen = new Set();
  let scrolled = await inspect('scroll', { top: 0 });
  let settled = await settleRows();
  for (let attempt = 0; attempt < 30 && selected.length < 4; attempt++) {
    await guard();
    const candidates = await inspect('candidates');
    report.diagnostics.selectionPages.push({ page: attempt + 1, scrollTop: settled.scrollTop, clientHeight: settled.clientHeight, scrollHeight: settled.scrollHeight, atEnd: settled.atEnd, candidateCount: candidates.length, candidateHashes: candidates.map(candidate => targetHash(candidate.serialized)), settlement: settled });
    for (const candidate of candidates) if (!seen.has(candidate.serialized)) { seen.add(candidate.serialized); selected.push(candidate); if (selected.length === 4) break; }
    if (selected.length >= 4) break;
    if (settled.atEnd) break;
    scrolled = await inspect('scroll'); settled = await settleRows();
  }
  report.diagnostics.selectedTargetHashes = selected.map(target => targetHash(target.serialized));
  return selected;
}
async function waitForNameBinding(target, marker, initial, trace) {
  const started = Date.now(); let marked = initial;
  trace.nameBinding = { timeoutMs: 2000, stable: false, polls: [] };
  while (Date.now() - started <= 2000) {
    trace.nameBinding.polls.push({ elapsedMs: Date.now() - started, ...safeRowTrace(marked) });
    // wasMarked is true only when the same actual Name node retained this
    // run's random marker from a preceding poll. The row and remarks uid are
    // re-read each time; a recycled row or stale wrapper cannot pass.
    if (marked.found && marked.marked && marked.peerMatches && marked.wasMarked && trace.nameBinding.polls.length >= 2) {
      trace.nameBinding.stable = true; trace.nameBinding.elapsedMs = Date.now() - started; return marked;
    }
    const remaining = 2000 - (Date.now() - started); if (remaining <= 0) break;
    await delay(Math.min(40, remaining)); if (Date.now() - started >= 2000) break;
    await guard(); if (Date.now() - started >= 2000) break;
    marked = await inspect('mark-row', { target, marker });
  }
  trace.nameBinding.elapsedMs = Date.now() - started;
  await inspect('clear-row-marker', { marker });
  throw new CheckFailure('native-name-binding-timeout');
}
async function findRow(target, action) {
  const marker = randomUUID();
  action.findRow = { initialScroll: await inspect('scroll', { top: 0 }), matched: false, pages: [] };
  let settled = await settleRows(); action.findRow.initialSettlement = settled;
  for (let attempt = 0; attempt < 30; attempt++) {
    await guard();
    let marked = await inspect('mark-row', { target, marker });
    const trace = { page: attempt + 1, ...safeRowTrace(marked), settlement: settled }; action.findRow.pages.push(trace);
    if (marked.found) marked = await waitForNameBinding(target, marker, marked, trace);
    if (marked.marked) {
      const locator = page.locator(`[data-free-ordinary-pin-target="${marker}"]`);
      requireCheck(await locator.count() === 1, 'marked-name-locator-not-unique');
      action.findRow.matched = true; action.findRow.matchedOnPage = attempt + 1;
      return { locator, marker };
    }
    // This viewport has now actually been inspected, including the final one.
    if (settled.atEnd) break;
    const scrolled = await inspect('scroll'); trace.afterScroll = scrolled;
    settled = await settleRows(); trace.afterScrollSettlement = settled;
  }
  throw new CheckFailure('target-row-not-visible');
}

// END row-verification

function requireSuccessfulRowDiagnostic() {
  let prior;
  try { prior = JSON.parse(fs.readFileSync(path.join(root, 'output/acceptance/ordinary-pins-split-row-trace.json'), 'utf8')); }
  catch { throw new CheckFailure('four-target-zero-pin-diagnostic-required'); }
  const actions = prior.diagnostics?.actions;
  requireCheck(prior.diagnosticOnly === true && prior.diagnosticCompleted === true && !prior.failureCode && prior.accountScopeHash === scope && prior.restoration?.scrollRestored === true && prior.diagnostics?.selectedTargetCount === 4 && prior.diagnostics?.nativeMenuClickAttempts === 0 && Array.isArray(actions) && actions.length === 4 && actions.every(action => action.kind === 'locate-only' && action.completed === true && !action.failureCode) && Object.entries(report.sourceHashes).every(([file, hash]) => prior.sourceHashes?.[file] === hash), 'four-target-zero-pin-diagnostic-required');
  report.checks.currentSourceFourTargetZeroPinDiagnostic = true;
}

// END diagnostic-guard

