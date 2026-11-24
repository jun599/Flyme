'use strict';

// This scenario extends the existing native event fixture without changing it.
// Both compared source revisions receive these same synthetic public pages.
const base = require('./dense-groups-events-performance.cjs');

function installSustainedGroupUI(account) {
  if (!account.platform.startsWith('whatsapp')) return;
  const log = window.__smp.dense;
  Object.assign(log, {
    sidebarRows: 8, sidebarPreviewUpdates: 0, sidebarUnreadUpdates: 0,
    selectedPreviewUpdates: 0, layoutClassChanges: 0,
    virtualizedRowsRemoved: 0, virtualizedMessageRowsRemoved: 0,
    maxMountedRows: 240, mountedRowLimit: 300
  });
  localStorage.setItem('last-wid-md', String(80000 + account.slot) + '@c.us');
  const pane = document.querySelector('#pane-side'), selected = pane.querySelector('[aria-selected="true"]');
  const style = document.createElement('style');
  style.textContent = '#pane-side{height:180px;box-sizing:border-box;display:grid;grid-template-columns:1fr 1fr;gap:0 12px;overflow:auto}#pane-side>[role=row]{min-width:0;padding:2px 4px}#pane-side .dense-preview{display:block;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#pane-side .dense-unread{float:right}#main{height:calc(100vh - 180px)}';
  document.head.append(style);
  const rows = [];
  for (let index = 0; index < 8; index++) {
    const group = window.__denseGroups.groups[index], id = group.id;
    id.user = id._serialized.split('@')[0]; id.server = 'g.us';
    group.__x_id = id;
    group.__x_contact = { __x_name: 'Public group ' + index };
    const row = index === 0 ? selected : document.createElement('div');
    row.setAttribute('role', 'row'); row.setAttribute('aria-selected', String(index === 0));
    if (index !== 0) {
      Object.defineProperty(row, '__reactProps$denseFixture', { value: { chat: group } });
      pane.append(row);
    }
    const title = document.createElement('span'); title.setAttribute('data-testid', 'cell-frame-title');
    const name = document.createElement('span'); name.dir = 'auto'; name.title = 'Public group ' + index; name.textContent = name.title;
    title.append(name);
    const preview = document.createElement('span'); preview.className = 'dense-preview'; preview.textContent = 'Public group preview';
    const unread = document.createElement('span'); unread.className = 'dense-unread'; unread.textContent = '0';
    row.replaceChildren(title, unread, preview);
    rows.push({ row, preview, unread });
  }
  const header = document.querySelector('#main > header'), name = document.createElement('span');
  name.setAttribute('data-testid', 'conversation-info-header-chat-title'); name.title = 'Public group 0'; name.textContent = name.title;
  header.replaceChildren(name);
  const messages = document.querySelector('#messages'), add = window.smp.add;
  window.smp.add = token => {
    const result = add(token);
    for (let index = 0; index < rows.length; index++) {
      rows[index].preview.textContent = 'Public group ' + index + ' arrival ' + result.ordinal;
      rows[index].unread.textContent = String(result.ordinal);
      log.sidebarPreviewUpdates++; log.sidebarUnreadUpdates++;
      if (index === 0) log.selectedPreviewUpdates++;
    }
    // Occasional layout/class changes remain observable. Most bursts are normal
    // text and counter updates, not artificial root replacement on every arrival.
    if (result.ordinal % 6 === 0) {
      messages.classList.toggle('dense-scroll-state'); log.layoutClassChanges++;
    }
    while (messages.children.length > log.mountedRowLimit) {
      const oldest = messages.firstElementChild;
      if (oldest.querySelector('[data-smp-token]')) log.virtualizedMessageRowsRemoved++;
      oldest.remove(); log.virtualizedRowsRemoved++;
    }
    log.maxMountedRows = Math.max(log.maxMountedRows, messages.children.length);
    return result;
  };
}

module.exports = account => base(account).replace('</body>', '<script>(' + installSustainedGroupUI.toString() + ')(' + JSON.stringify(account) + ');</script></body>');
