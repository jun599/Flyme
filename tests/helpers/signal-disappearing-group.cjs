'use strict';
// Real, embedded Signal Desktop and the official encrypted loopback transport.
// A local LibreTranslate responder makes the provider output and latency known.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

function createGroupAcceptance(out) {
  const control = ['The library opens at nine.', '图书馆九点开门。'];
  const timed = ['The tea is ready now.', '茶已经泡好了。'];
  const late = ['The clock is ticking.', '时钟正在走动。'];
  const replies = new Map([control, timed, late]);
  const requested = new Set();
  let service, group, emptyData, releaseLate;
  return {
    async configure(store) {
      service = http.createServer(async (req, res) => {
        if (req.method !== 'POST' || req.url !== '/translate') {
          res.writeHead(404).end(); return;
        }
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const { q } = JSON.parse(raw);
        if (!replies.has(q)) { res.writeHead(422).end(); return; }
        requested.add(q);
        if (q === late[0]) await new Promise(resolve => { releaseLate = resolve; });
        if (!res.destroyed) res.writeHead(200, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ translatedText: replies.get(q) }));
      });
      await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
      store.saveSettings({ removeEndpoint: false,
        translation: { provider: 'libretranslate', endpoint: 'http://127.0.0.1:' + service.address().port } });
    },
    async createGroup(bootstrap, { StorageState, EMPTY_DATA_MESSAGE }) {
      const { phone, contacts: [peer] } = bootstrap;
      group = await peer.createGroup({ title: 'Flyme timer test', members: [peer, phone] });
      const state = StorageState.getEmpty().updateAccount({ profileKey: phone.profileKey.serialize(), givenName: phone.profileName });
      await phone.setStorageState(state.addGroup(group, { whitelisted: true }).pinGroup(group));
      emptyData = EMPTY_DATA_MESSAGE;
    },
    async run({ person, account, data, visible, wait, mark, results }) {
      const { page, bootstrap } = person;
      const peer = bootstrap.contacts[0];
      const groupRow = page.locator('#LeftPane').getByTestId(group.id);
      await groupRow.click();
      assert.ok(visible(), 'the selected Signal window must be visible inside the real host');
      const stack = page.locator('.Inbox__conversation-stack');
      const message = text => stack.getByText(text, { exact: true });
      async function deliver([body], seconds) {
        const timestamp = Date.now();
        await peer.sendRaw(bootstrap.desktop, {
          content: { dataMessage: { ...emptyData, body, groupV2: group.toContext(),
            timestamp: BigInt(timestamp), expireTimer: seconds } },
          pniSignatureMessage: null, senderKeyDistributionMessage: null,
        }, { timestamp });
        await message(body).waitFor({ state: 'visible' });
        if (seconds > 0) {
          // Start Signal's native read timer on its linked phone even if the
          // embedded desktop lacks OS focus on a shared development machine.
          await bootstrap.phone.sendRaw(bootstrap.desktop, {
            content: { syncMessage: { content: null, read: [{
              senderAciBinary: peer.device.aciRawUuid, timestamp: BigInt(timestamp), senderAci: null,
            }], stickerPackOperation: null, viewed: null, padding: null } },
            pniSignatureMessage: null, senderKeyDistributionMessage: null,
          }, { timestamp: Date.now() });
        }
      }
      const cache = path.join(data, 'signal-translations', 'signal-translation-' +
        createHash('sha256').update(account).digest('hex') + '.json');
      await deliver(control, 0);
      await message(control[1]).waitFor({ state: 'visible', timeout: 20000 });
      const snapshot = await wait('ordinary group translation persisted', () => {
        if (fs.existsSync(cache)) {
          const bytes = fs.readFileSync(cache, 'utf8');
          if (bytes.includes(control[1])) return bytes;
        }
        return false;
      });
      mark('A real paired Signal group receives and displays the ordinary control and persists its translation');
      await deliver(timed, 12);
      await message(timed[1]).waitFor({ state: 'visible', timeout: 9000 });
      assert.ok(await message(timed[0]).isVisible());
      assert.ok(requested.has(timed[0]));
      const bubble = message(timed[1]).locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " module-message " )][1]');
      assert.ok(await bubble.getByText(timed[0], { exact: true }).isVisible(), 'translation and source must share the native message');
      await page.screenshot({ path: path.join(out, 'group-timer-visible.png') });
      mark('The disappearing group text and its translation are visible in the same native message');
      await message(timed[0]).waitFor({ state: 'detached', timeout: 35000 });
      assert.equal(await message(timed[1]).count(), 0);
      assert.ok(await message(control[1]).isVisible());
      mark('Signal naturally expires the group message and removes its translation while the control remains');
      await deliver(late, 5);
      await wait('deferred provider was called', () => Boolean(releaseLate), 4000);
      await message(late[0]).waitFor({ state: 'detached', timeout: 25000 });
      releaseLate();
      await page.waitForTimeout(1300); // exceed the host persistent translation buffer interval
      assert.equal(await message(late[1]).count(), 0);
      assert.ok(visible());
      assert.equal(fs.readFileSync(cache, 'utf8'), snapshot);
      await page.screenshot({ path: path.join(out, 'group-timer-expired.png') });
      results.groupExpiry = { clientVisible: true, naturalExpiry: true, lateResultAbsent: true,
        requestedTestBodies: requested.size, cacheUnchangedFromOrdinaryControl: true };
      mark('A provider response released after native expiry never appears; the account cache remains byte-identical');
    },
    async close() {
      releaseLate?.();
      if (service?.listening) await new Promise(resolve => service.close(resolve));
    },
  };
}

module.exports = { createGroupAcceptance };
