'use strict';

// Ordinary WhatsApp only. The original pure plugin does not contain these hooks.
// The preload receives no credentials and exposes no bridge to the website.
// Static basis: iTrema.js SHA256 dd3ad50c19dcbc98bd090cacfff99b4effdce7fb9e5e0989b4731e3f4e681507.
// Original character ranges: divider CSS C60237..83073; native pin bridge C92241+;
// divider creation C216371+ and storage restore C218485+. The stable list partition
// is in shared s3loYR, decoded L3076+, inside the explicit !whatsapp-pure branch.
const { ipcRenderer, contextBridge } = require('electron');

(function startWhatsAppEnhancements() {
  if (process.isMainFrame === false || window.top !== window) return;

  let pageToken = crypto.randomUUID(), chatPageToken = '';
  const dividerCss = '.hg-drag-cloumn{position:absolute;top:0;bottom:0;width:6px;z-index:99999;right:0;cursor:col-resize;transition:all .3s;border-radius:100%;}.hg-drag-cloumn:hover{background:#1fa855;}.hg-drag-cloumn:hover::after{content:"";position:absolute;left:2px;top:0;width:2px;height:100%;background-color:#fff;}';
  let enabled = false, stopped = false, readOnlyInspection = true, lastStatus = '', timer = null;
  let presentationActive = true, nextNativeCheckAt=0;
  let pinState = { pinHook: 'waiting', listHook: 'waiting', reasonCodes: ['configuration-pending'] };
  let dividerState = 'waiting', dividerReasons = [], divider = null, style = null, dragging = false;
  const changedStyles = new Map();

  function publish() {
    if (stopped) return;
    const status = { pageToken, pinHook: pinState.pinHook, listHook: pinState.listHook, divider: dividerState, reasonCodes: [...new Set([...pinState.reasonCodes, ...dividerReasons])].slice(0, 12), readOnlyInspection };
    const signature = JSON.stringify(status);
    if (signature === lastStatus) return;
    lastStatus = signature;
    ipcRenderer.send('free:wa:enhancements-status', status);
  }

  function writeStyle(element, value) {
    let entry = changedStyles.get(element);
    if (!entry) { entry = { original: element.getAttribute('style'), applied: null }; changedStyles.set(element, entry); }
    element.setAttribute('style', value);
    entry.applied = element.getAttribute('style');
  }

  function dividerTargets() {
    const side = document.querySelector('#side'), parent = side?.parentElement;
    const drawer = parent?.previousElementSibling?.firstElementChild;
    return side?.isConnected && parent?.isConnected && drawer?.isConnected ? { side, parent, drawer } : null;
  }

  function endDrag() {
    dragging = false;
    document.removeEventListener('mousemove', moveDivider, true);
    document.removeEventListener('mouseup', endDrag);
  }

  function moveDivider(event) {
    if (!enabled || !presentationActive || !dragging) return;
    const targets = dividerTargets();
    if (!targets || !Number.isFinite(event.clientX)) { endDrag(); dividerState = 'unavailable'; dividerReasons = ['divider-layout-unavailable']; publish(); return; }
    // iTrema: clientX - #side.parentElement.left + the original 6 px grip.
    const width = event.clientX - targets.parent.getBoundingClientRect().left + 6;
    const value = `flex:0 0 ${width}px`;
    try {
      localStorage.setItem('hg-drag-position', value);
      writeStyle(targets.parent, value);
      writeStyle(targets.drawer, value);
      dividerState = 'ready';
      dividerReasons = [];
    } catch { endDrag(); dividerState = 'unavailable'; dividerReasons = ['divider-storage-unavailable']; }
    publish();
  }

  function beginDrag() {
    if (!enabled || !presentationActive) return;
    dragging = true;
    document.addEventListener('mousemove', moveDivider, { capture: true });
    document.addEventListener('mouseup', endDrag);
  }

  function removeDivider() {
    endDrag();
    if (divider) { divider.removeEventListener('mousedown', beginDrag); divider.remove(); divider = null; }
    if (style) { style.remove(); style = null; }
    for (const [element, entry] of changedStyles) {
      if (element.getAttribute('style') !== entry.applied) continue;
      if (entry.original === null) element.removeAttribute('style'); else element.setAttribute('style', entry.original);
    }
    changedStyles.clear();
  }

  function reconcileDivider() {
    const targets = dividerTargets();
    if (!targets) {
      if (divider && !divider.isConnected) removeDivider();
      dividerState = 'waiting'; dividerReasons = ['divider-layout-pending']; return;
    }
    if (divider?.parentElement === targets.parent && divider.isConnected) return;
    removeDivider();
    try {
      const saved = localStorage.getItem('hg-drag-position');
      if (saved) {
        // Only the original full flex value is accepted, never arbitrary stored CSS.
        if (!/^flex:\s*0\s+0\s+-?(?:\d+(?:\.\d+)?|\.\d+)px;?\s*$/.test(saved)) {
          dividerState = 'unavailable'; dividerReasons = ['divider-saved-width-invalid']; return;
        }
        writeStyle(targets.parent, saved); writeStyle(targets.drawer, saved);
      }
      style = document.createElement('style');
      style.textContent = dividerCss;
      (document.head || document.documentElement).appendChild(style);
      divider = document.createElement('div'); divider.className = 'hg-drag-cloumn';
      divider.addEventListener('mousedown', beginDrag); targets.parent.appendChild(divider);
      dividerState = 'ready'; dividerReasons = [];
    } catch { removeDivider(); dividerState = 'unavailable'; dividerReasons = ['divider-storage-unavailable']; }
  }

  function updateNativeHooks(active) {
    if (typeof contextBridge?.executeInMainWorld !== 'function') return { pinHook: 'unavailable', listHook: 'unavailable', reasonCodes: ['main-world-api-unavailable'] };
    try { return contextBridge.executeInMainWorld({ func: reconcileWhatsAppNativePins, args: [active] }); }
    catch { return { pinHook: 'unavailable', listHook: 'unavailable', reasonCodes: ['native-hook-unavailable'] }; }
  }

  function reconcile() {
    if (!enabled || stopped) return;
    const now=performance.now();
    if(now>=nextNativeCheckAt){
      pinState=updateNativeHooks(true);
      nextNativeCheckAt=now+(pinState.pinHook==='ready'&&pinState.listHook==='ready'?1000:200);
    }
    if (presentationActive) reconcileDivider();
    publish();
  }

  ipcRenderer.on('free:chat:config', (_event, payload) => {
    if (stopped || !payload || typeof payload !== 'object' || Array.isArray(payload)) return;
    if (payload.platform === 'whatsapp' && typeof payload.pageToken === 'string' && /^[\w-]{8,100}$/.test(payload.pageToken)) {
      // Navigation can revoke our startup token before even the first chat
      // config arrives. Each new chat token restores only this authorization;
      // existing native hooks and layout remain intact.
      if (chatPageToken !== payload.pageToken) {
        pageToken = crypto.randomUUID(); lastStatus = '';
        ipcRenderer.send('free:wa:enhancements-ready', { pageToken });
      }
      chatPageToken = payload.pageToken;
    }
    const next = payload.platform === 'whatsapp' && payload.settings?.readOnlyInspection === false;
    readOnlyInspection = payload.settings?.readOnlyInspection !== false;
    if (!next) {
      if (enabled) { clearInterval(timer); timer = null; removeDivider(); updateNativeHooks(false); }
      enabled = false;
      pinState = { pinHook: 'waiting', listHook: 'waiting', reasonCodes: [readOnlyInspection ? 'read-only-inspection' : 'ordinary-whatsapp-required'] };
      dividerState = 'waiting'; dividerReasons = [];
      publish(); return;
    }
    if (enabled) { publish(); return; }
    enabled = true;nextNativeCheckAt=0;reconcile(); timer = setInterval(reconcile, 200);
  });

  ipcRenderer.on('free:chat:presentation', (_event, payload) => {
    if (stopped || typeof payload?.active !== 'boolean' || presentationActive === payload.active) return;
    presentationActive = payload.active;
    if (!presentationActive) endDrag();
    else if (enabled) { nextNativeCheckAt=0;reconcile(); }
  });

  window.addEventListener('pagehide', () => {
    if (enabled) { clearInterval(timer); removeDivider(); updateNativeHooks(false); }
    enabled = false; stopped = true;
  }, { once: true });
  ipcRenderer.send('free:wa:enhancements-ready', { pageToken });
  publish();
})();

// Fixed, independently written main-world function; no original Free script is
// evaluated. Native method/FlatList adapters are installed only as a complete pair.
function reconcileWhatsAppNativePins(enabled) {
  const stateKey = Symbol.for('free.rebuild.whatsapp.native-pins.v1');
  const result = (state, reason) => ({ pinHook: state, listHook: state, reasonCodes: reason ? [reason] : [] });
  let state = window[stateKey];
  if (state && state.owner !== 'free-rebuild-native-pins-v1') return result('unavailable', 'native-hook-state-conflict');
  const removeHooks=()=>{
    if(!state)return;
    state.enabled = false;
    for (const patch of state.patches) {
      if (Object.getOwnPropertyDescriptor(patch.holder, patch.key)?.value === patch.wrapper) Object.defineProperty(patch.holder, patch.key, patch.original);
    }
    for (const [chat, pin] of state.changedPins) {
      try { if (chat.pin === pin.applied) chat.pin = pin.original; } catch { /* A disposed website model needs no restoration. */ }
    }
    delete window[stateKey];
    state=null;
  };
  if (!enabled) {
    removeHooks();
    return result('waiting', 'read-only-inspection');
  }

  const loader = typeof window.require === 'function' ? window.require : typeof window.importFn === 'function' ? window.importFn : null;
  if (!loader) {removeHooks();return result('waiting', 'native-modules-pending');}
  let bridge, collection, flatList;
  try {
    bridge = loader('WAWebChatPinBridge');
    collection = loader('WAWebChatCollection')?.ChatCollection;
    flatList = loader('WAWebFlatList.react');
  } catch {removeHooks();return result('waiting', 'native-modules-pending');}
  if(state){
    const intact=state.bridge===bridge&&state.collection===collection&&state.flatList===flatList&&Object.getOwnPropertyDescriptor(flatList,state.listExportKey)?.value===state.listExportValue&&state.patches.every(patch=>Object.getOwnPropertyDescriptor(patch.holder,patch.key)?.value===patch.wrapper);
    if(intact)return state.enabled?result(state.error?'unavailable':'ready',state.error):result('unavailable',state.error||'native-hook-unavailable');
    // A bounded health check may find a replaced module/export. Only restore
    // methods still owned by this installation, then revalidate the whole pair.
    removeHooks();
  }
  if (typeof bridge?.getPinLimit !== 'function' || typeof bridge?.setPin !== 'function' || typeof collection?.get !== 'function') return result('unavailable', 'native-pin-api-shape-unconfirmed');

  // The original injects immediately before `var ... = props.ref` in this
  // particular list component. Accept only that demonstrable props path; never
  // substitute DOM reordering or a different native list component.
  const candidates = [];
  const addCandidate = (holder, key, exportKey=key) => {
    const descriptor = holder && Object.getOwnPropertyDescriptor(holder, key);
    if (!descriptor || !descriptor.writable || typeof descriptor.value !== 'function') return;
    let text;
    try { text = Function.prototype.toString.call(descriptor.value); } catch { return; }
    const parameter = /^function\s*\w*\s*\(\s*([A-Za-z_$][\w$]*)\s*[,)]/.exec(text)?.[1];
    // WA may declare uninitialized locals before the ref in the same var statement.
    const ref = /\bvar\s+(?:[A-Za-z_$][\w$]*\s*,\s*)*[A-Za-z_$][\w$]*\s*=\s*([A-Za-z_$][\w$]*)\.ref\b/.exec(text)?.[1];
    if (parameter && ref === parameter) candidates.push({ holder, key, exportKey, original: descriptor });
  };
  if (flatList && typeof flatList === 'object') {
    for (const key of Object.getOwnPropertyNames(flatList)) {
      const value = Object.getOwnPropertyDescriptor(flatList, key)?.value;
      if (typeof value === 'function') addCandidate(flatList, key);
      else if (value && typeof value === 'object' && Object.getOwnPropertyDescriptor(value, '$$typeof')?.value === Symbol.for('react.memo')) addCandidate(value, 'type',key);
    }
  }
  if (candidates.length !== 1) return result('unavailable', candidates.length ? 'native-list-shape-ambiguous' : 'native-list-shape-unconfirmed');
  const pinDescriptor = Object.getOwnPropertyDescriptor(bridge, 'setPin'), limitDescriptor = Object.getOwnPropertyDescriptor(bridge, 'getPinLimit');
  if (!pinDescriptor?.writable || !limitDescriptor?.writable) return result('unavailable', 'native-pin-api-not-writable');
  let pins;
  try {
    const saved = localStorage.getItem('hg-pin-chat'), parsed = saved ? JSON.parse(saved) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.entries(parsed).some(([key, value]) => !key || !Number.isFinite(value) || value <= 0)) return result('unavailable', 'native-pin-storage-invalid');
    pins = Object.assign(Object.create(null), parsed);
  } catch { return result('unavailable', 'native-pin-storage-unavailable'); }
  state = { owner: 'free-rebuild-native-pins-v1', enabled: true, pins, patches: [], changedPins: new Map(), error: '',bridge,collection,flatList };

  const restorePin = (chat, prior) => {
    try { if (chat.pin === prior.applied) chat.pin = prior.original; }
    catch { state.error = 'native-pin-restore-unavailable'; return false; }
    state.changedPins.delete(chat); return true;
  };

  const list = candidates[0], originalList = list.original.value;
  const listWrapper = function (...args) {
    const props = args[0];
    if (state.enabled && props && props['aria-rowcount'] && Array.isArray(props.data) && props.data.length && Object.keys(state.pins).length) {
      const pinned = [], others = [];
      for (const item of props.data) {
        try {
          const chat = item.data || item;
          let user = chat.id.user;
          if (chat.id.isLid()) user = chat.contact?.phoneNumber?.user || user;
          const time = state.pins[user] || state.pins[chat.id.user];
          if (time) {
            let prior = state.changedPins.get(chat);
            if (!prior) { prior = { original: chat.pin, applied: null, key: user }; state.changedPins.set(chat, prior); }
            else if (chat.pin !== prior.applied) prior.original = chat.pin;
            prior.key = Object.hasOwn(state.pins, user) ? user : chat.id.user;
            chat.pin = time; prior.applied = time; pinned.push(item);
          } else others.push(item);
        } catch { others.push(item); }
      }
      // Match the original stable partition. There is no timestamp sort.
      props.data = pinned.concat(others);
    }
    return Reflect.apply(originalList, this, args);
  };
  const pinWrapper = function (...args) {
    if (!state.enabled) return Reflect.apply(pinDescriptor.value, this, args);
    const input = args[0];
    if (!input || !input.chatId || !Number.isFinite(input.newPinTime)) return Promise.reject(new Error('WhatsApp pin arguments are unavailable'));
    let user, chat;
    try {
      chat = collection.get(input.chatId);
      user = chat?.contact?.phoneNumber?.user || input.chatId.user;
    } catch { return Promise.reject(new Error('WhatsApp pin identity is unavailable')); }
    if (typeof user !== 'string' || !user || user.length > 200) return Promise.reject(new Error('WhatsApp pin identity is unavailable'));
    const keys = new Set([user, input.chatId.user, chat?.id?.user].filter(key => typeof key === 'string' && key && key.length <= 200));
    const pin = input.newPinTime !== 0, existed = [...keys].some(key => Object.hasOwn(state.pins, key));
    const next = Object.assign(Object.create(null), state.pins);
    if (pin) next[user] = Date.now(); else for (const key of keys) delete next[key];
    try { localStorage.setItem('hg-pin-chat', JSON.stringify(next)); }
    catch { state.error = 'native-pin-storage-unavailable'; return Promise.reject(new Error('Local WhatsApp pin storage is unavailable')); }
    state.pins = next; state.error = '';
    if (!pin) {
      for (const [model, prior] of state.changedPins) if (keys.has(prior.key)) restorePin(model, prior);
      if (state.error) return Promise.reject(new Error('Local WhatsApp pin state restoration is unavailable'));
    }
    // Unpinning a pre-existing native pin delegates to the native bridge. Local
    // pins are removed locally and never cause a platform unpin request.
    return pin || existed ? Promise.resolve() : Reflect.apply(pinDescriptor.value, this, args);
  };
  const limitWrapper = () => Infinity;
  state.listExportKey=list.exportKey;state.listExportValue=list.holder===flatList?listWrapper:list.holder;
  const patches = [
    { ...list, wrapper: listWrapper },
    { holder: bridge, key: 'getPinLimit', original: limitDescriptor, wrapper: limitWrapper },
    { holder: bridge, key: 'setPin', original: pinDescriptor, wrapper: pinWrapper }
  ];
  try {
    for (const patch of patches) {
      Object.defineProperty(patch.holder, patch.key, { ...patch.original, value: patch.wrapper });
      state.patches.push(patch);
    }
    Object.defineProperty(window, stateKey, { value: state, configurable: true });
  } catch {
    state.enabled = false;
    for (const patch of state.patches) if (Object.getOwnPropertyDescriptor(patch.holder, patch.key)?.value === patch.wrapper) Object.defineProperty(patch.holder, patch.key, patch.original);
    return result('unavailable', 'native-hook-unavailable');
  }
  return result('ready');
}
