'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// The original row is rendered by the platform fixture. Mark its native model
// before MutationObserver sees it. The public test translator runs in Flyme.
async function appendNative(page, platform, id, text, seconds, reusedId) {
  await page.evaluate(({platform, id, text, seconds, reusedId}) => {
    const timestamp = Math.floor(Date.now() / 1000);
    const wa = platform.startsWith('whatsapp');
    const idAttribute = wa ? 'data-id' : platform === 'telegram-k' ? 'data-mid' : 'data-message-id';
    const findRow = key => document.querySelector('['+idAttribute+'="'+key+'"]');
    if (wa) {
      fixture.append(text, {id, remoteUser: '90001', remoteServer: 'g.us', timestamp});
      if (seconds) {
        const row = findRow(id);
        let fiber = row.__reactFiber$fixture;
        while (fiber.return) fiber = fiber.return;
        fiber.memoizedProps.msg.__x_ephemeralDuration = seconds;
      }
    } else {
      fixture.append(text, {id, timestamp});
      if (platform === 'telegram-k') {
        if (seconds) apiManagerProxy.mirrors.messages['0_history'][id].ttl_period = seconds;
      } else if (seconds) {
        telegramContextFixture.global.messages.byChatId['-1001'].byId[id].ttlPeriod = seconds;
      }
    }
    if (reusedId) {
      const original = findRow(reusedId);
      const fresh = findRow(id);
      original.setAttribute(idAttribute,id);
      original.replaceChildren(...Array.from(fresh.childNodes));
      if (wa) {
        Object.defineProperty(original,'__reactFiber$fixture',Object.getOwnPropertyDescriptor(fresh,'__reactFiber$fixture'));
        fresh.parentElement.remove();
      } else fresh.remove();
    }
  }, {platform, id, text, seconds, reusedId});
}

async function run({app, accounts, select, conversation, callCount, row, translated, pass, wait, until, stop, profile, output}) {
  const ordinary = [];
  const transient = [];
  for (const g of accounts) {
    await select(g);
    await conversation(g, 'A', 'group');
    const add = (id, text, seconds) => appendNative(g.page, g.platform, id, text, seconds);
    const remove = id => row(g,id).evaluate(el => el.remove());
    const regular = 'Public restore ordinary control '+g.platform;
    const temporary = 'Public restore disappearing marker '+g.platform;
    const delayed = 'Public restore disappearing delayed '+g.platform;
    ordinary.push(regular);
    transient.push(temporary, delayed);
    await add('7101', regular);
    await translated(g,'7101',regular);
    assert.equal(await callCount(regular),1);
    await add('7102',regular,60);
    await translated(g,'7102',regular);
    assert.equal(await callCount(regular),2,'disappearing group row must bypass identical durable entry: '+g.platform);
    await remove('7102');
    pass(g.platform+': same text in an ordinary and a disappearing group row is translated independently');

    await add('7103',temporary,5);
    await translated(g,'7103',temporary);
    await g.page.screenshot({path:path.join(output,g.platform+'-disappearing-translation.png')});
    await until(async () => {
      assert.equal(await row(g,'7103').count(),1);
      return !(await row(g,'7103').locator('.hg-translate-res').count());
    },g.platform+' displayed translation is removed at its deadline before native removal',12000);
    await remove('7103');
    assert.equal(await g.page.getByText('公开缓存译文：'+temporary,{exact:true}).count(),0);
    pass(g.platform+': visible translation disappears at its deadline and leaves no detached result');

    await add('7104',delayed,60);
    await until(async()=>await callCount(delayed)===1,g.platform+' delayed request reaches service');
    await appendNative(g.page,g.platform,'7105',regular,null,'7104');
    await translated(g,'7105',regular);
    await app.evaluate((_electron, text) => {
      const resume = globalThis.restoreHolds.get(text);
      if (!resume) throw Error('Translation service was not held');
      globalThis.restoreHolds.delete(text);resume();
    },delayed);
    await translated(g,'7105',regular);
    assert.equal(await callCount(regular),2,'ordinary cache still usable');
    await wait(400);
    assert.equal(await g.page.getByText('公开缓存译文：'+delayed,{exact:true}).count(),0);
    assert.equal(await row(g,'7104').count(),0);
    assert.deepEqual(await g.page.evaluate(()=>fixture.sent),[]);
    pass(g.platform+': late result stays absent after physical row reuse, and ordinary cached control is still reusable');
  }
  await stop();
  const names=fs.readdirSync(profile).filter(name=>/^translation-cache(?:[.-].*)?\.json(?:\.tmp)?$/.test(name));
  assert(names.length>0,'expected ordinary cache files');
  const translations=names.flatMap(name=>Object.values(JSON.parse(fs.readFileSync(path.join(profile,name),'utf8'))).flatMap(Object.values));
  assert.deepEqual(translations.toSorted(),ordinary.map(text=>'公开缓存译文：'+text).toSorted());
  for(const name of names) {
    const data=fs.readFileSync(path.join(profile,name),'utf8');
    for(const text of transient) assert(!data.includes(text),name+' must not retain disappearing source or translation');
  }
  pass('Clean production exit flushed exact four ordinary translations with zero disappearing records');
}
module.exports={run};
