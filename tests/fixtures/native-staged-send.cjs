'use strict';
// Reuse the authored platform documents. These controls only change the local
// fixture's DOM/native acceptance; they never replace production IPC or replies.
const fs = require('node:fs');
const path = require('node:path');

function install() {
  const events = [];
  let removedButton;
  for (const type of ['keydown', 'compositionstart', 'compositionend']) {
    document.addEventListener(type, event => {
      if (events.length >= 100) events.shift();
      events.push({ type, trusted: event.isTrusted, key: event.key || '', keyCode: event.keyCode || 0, composing: event.isComposing === true });
    }, true);
  }
  window.nativeStageFixture = {
    events,
    removeSend() {
      const node = document.querySelector('#main footer button, .chat-input .btn-send.send, .middle-column-footer .send.Button');
      if (!node || removedButton) throw Error('Authored send control is unavailable or already removed');
      removedButton = { node, parent: node.parentNode, next: node.nextSibling };
      node.remove();
    },
    restoreSend() {
      if (!removedButton) throw Error('Authored send control was not removed');
      const { node, parent, next } = removedButton;
      parent.insertBefore(node, next?.parentNode === parent ? next : null);
      removedButton = null;
    },
    snapshot() {
      return { draft: fixture.value(), sent: [...fixture.sent], events: [...events], visible: document.visibilityState, focused: document.hasFocus() };
    }
  };
}

module.exports = function nativeStagedFixture(platform) {
  const file = platform.startsWith('whatsapp') ? 'wa-current.html' : 'chat-page.html';
  return fs.readFileSync(path.join(__dirname, file), 'utf8')
    .replace('</body>', '<script>(' + install.toString() + ')();</script></body>');
};
