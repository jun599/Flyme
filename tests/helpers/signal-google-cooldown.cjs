'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

async function verifyGoogleCooldown({person, account, app, wait, mark, results, out, visible}) {
  const {page, bootstrap} = person;
  const source = 'The library opens after the storm.';
  const translation = '暴风雨过后，图书馆才开门';
  const peer = bootstrap.contacts[0];
  assert.ok(visible(), 'Expected the embedded native Signal window');
  await app.evaluate(({session}, {source, translation, account}) => {
    const trace = globalThis.signalCooldownTrace = { calls: [], ids: [], cancellations: [] };
    const socket = globalThis.switchTestBridge.registrations.get(account).socket;
    socket.on('message', raw => {
      const frame = JSON.parse(raw);
      if (frame.method === 'translate' && frame.params.text === source) trace.ids.push(frame.id);
      if (frame.method === 'cancel' && trace.ids.includes(frame.params.requestId)) trace.cancellations.push(frame.params.requestId);
    });
    session.fromPartition('flyme-google-translation', {cache:false}).protocol.handle('https', request => {
      const url = new URL(request.url);
      if (url.origin !== 'https://translate.googleapis.com' || url.pathname !== '/translate_a/single' || url.searchParams.get('q') !== source)
        return new Response(null, {status:400});
      trace.calls.push({wall:Date.now(), elapsed:performance.now()});
      if (trace.calls.length === 1) return new Response(null, {status:429, headers:{'Retry-After':'70'}});
      return Response.json([[[translation, source]]]);
    });
  }, {source, translation, account});
  const trace = () => app.evaluate(() => globalThis.signalCooldownTrace);
  await peer.sendText(bootstrap.desktop, source, {timestamp:Date.now()});
  await page.locator('#LeftPane').getByTestId(peer.device.aci).click();
  const body = page.locator('.Inbox__conversation-stack').getByText(source, {exact:true});
  const bubble = body.locator('xpath=ancestor::*[contains(concat(" ",normalize-space(@class)," ")," module-message ")][1]');
  await body.waitFor();
  const first = await wait('first Google 429', async () => (await trace()).calls[0]);
  // Measure actual elapsed wall time. No clock overrides in the client, host or provider.
  await delay(Math.max(0, first.wall + 62000 - Date.now()));
  const checkpoint = await trace();
  const failure = bubble.getByTestId('flyme-incoming-error');
  const translated = bubble.getByTestId('flyme-incoming-translation');
  results.midpoint = {elapsedMs:Date.now()-first.wall, calls:checkpoint.calls.length,
    bridgeRequests:checkpoint.ids.length, cancellations:checkpoint.cancellations.length,
    failed:await failure.isVisible(), translated:await translated.isVisible()};
  await page.screenshot({path:path.join(out,'signal-before-recovery.png')});
  assert.equal(checkpoint.calls.length, 1);
  assert.equal(checkpoint.ids.length, 1);
  assert.equal(checkpoint.cancellations.length, 0);
  assert.equal(results.midpoint.failed, false);
  assert.equal(results.midpoint.translated, false);
  assert.ok(await body.isVisible());
  mark('At 62 seconds the same incoming Signal message is visible, with one pending translation and no failure or cancellation');
  await translated.filter({hasText:translation}).waitFor({timeout:25000});
  assert.equal(await translated.textContent(), translation);
  const final = await trace();
  assert.deepEqual(final.ids, checkpoint.ids);
  assert.equal(final.cancellations.length, 0);
  assert.equal(final.calls.length, 2);
  const probeAtMs = final.calls[1].elapsed - first.elapsed;
  assert.ok(probeAtMs >= 70000, 'Google probe started at ' + probeAtMs + ' ms');
  assert.ok(visible());
  assert.ok(await body.isVisible());
  assert.equal(await failure.count(), 0);
  results.recovery = {retryAfterSeconds:70, probeAtMs,
    renderedMs:Number(await translated.getAttribute('data-flyme-translation-ms')),
    bridgeRequests:final.ids.length, googleRequests:final.calls.length, cancellations:final.cancellations.length};
  assert.ok(results.recovery.renderedMs >= 60000);
  await page.screenshot({path:path.join(out,'signal-after-recovery.png')});
  mark('After a single automatic Google probe, the original Signal bubble displays its translation without any UI retry');
}
module.exports = {verifyGoogleCooldown};
