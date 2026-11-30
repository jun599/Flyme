'use strict';

// This fixture uses generated Signal identities exclusively. Both desktop
// accounts send to the same primary device, which decrypts and identifies the
// sender independently of Flyme's account labels and Signal's chat UI.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { randomUUID } = require('node:crypto');

const contactName = 'Flyme shared update recipient';
const editor = '.ConversationView__composition-area [data-testid=CompositionInput][data-enabled=true] .ql-editor';

function createUpdateAcceptance([mode, nextSource, feedDirectory]) {
  const update = mode === '--update-component';
  const downloadStarted = Promise.withResolvers(), releaseDownload = Promise.withResolvers();
  let server, nextVersion, componentRequests = 0;

  function useSharedContact(mock) {
    const createDevice = mock.createPrimaryDevice.bind(mock);
    let recipient;
    mock.createPrimaryDevice = (options,...args) => {
      if (options?.profileName !== contactName) return createDevice(options,...args);
      recipient ??= createDevice(options,...args);
      return recipient;
    };
  }

  async function plan() {
    if (!update) return {};
    assert.ok(nextSource && feedDirectory, 'Expected candidate source and component feed directory');
    const source = fs.realpathSync(nextSource), feed = fs.realpathSync(feedDirectory);
    const manifest = fs.readFileSync(path.join(feed,'latest.json'));
    nextVersion = JSON.parse(fs.readFileSync(path.join(source,'package.json'))).version;
    const zip = 'Flyme-Signal-' + nextVersion + '-windows-x64.zip';
    const file = path.join(feed,zip);
    const size = fs.statSync(file).size;
    server = http.createServer(async (request,response) => {
      if (request.method === 'GET' && request.url === '/signal/latest.json') {
        response.writeHead(200,{'Content-Type':'application/json'});
        response.end(manifest);
      } else if (request.method === 'GET' && request.url === '/signal/' + zip) {
        componentRequests++;
        downloadStarted.resolve();
        await releaseDownload.promise;
        if (response.destroyed) return;
        response.writeHead(200,{'Content-Length':size,'Content-Type':'application/zip'});
        const stream = fs.createReadStream(file);
        response.once('close', () => stream.destroy());
        stream.on('error',error=>response.destroy(error)).pipe(response);
      } else {
        response.writeHead(404);response.end();
      }
    });
    await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
    return {upstream:source,feedURL:'http://127.0.0.1:'+server.address().port+'/signal/latest.json'};
  }

  async function run(ctx) {
    const { app,hostPage,A,B,ids,mark,platformSelect,invoke,wait,peers,pw,results } = ctx;
    const pair = [[ids.one,A],[ids.two,B]];
    const friend = A.bootstrap.contacts[0];
    assert.equal(friend,B.bootstrap.contacts[0]);
    assert.notEqual(A.bootstrap.desktop.aci,B.bootstrap.desktop.aci);
    const token = randomUUID();
    async function processVersion(id,person) {
      const observed = await app.evaluate((e,id)=>globalThis.switchTestVersions.get(id),id);
      assert.equal(observed.pid,person.pid);
      return observed.version;
    }
    const oldVersion = await processVersion(ids.one,A);
    assert.equal(await processVersion(ids.two,B),oldVersion);
    const row = person => person.page.locator('#LeftPane').getByTestId(friend.device.aci);
    const timeline = person => person.page.locator('.module-timeline__messages__container');
    let previousMessages;

    async function exercise(stage) {
      const incoming = [], outgoing = [];
      for (let i=0;i<pair.length;i++) {
        incoming.push(token+' '+stage+' to account '+i);
        outgoing.push(token+' '+stage+' from account '+i);
      }
      await Promise.all(pair.map(([,person],i)=>friend.sendText(person.bootstrap.desktop,incoming[i],{timestamp:Date.now()+i})));
      for (const [i,[id,person]] of pair.entries()) {
        await platformSelect(id);
        await row(person).click();
        await timeline(person).getByText(incoming[i],{exact:true}).waitFor();
        assert.equal(await timeline(person).getByText(incoming[1-i],{exact:true}).count(),0,'Another account\'s private incoming marker appeared');
        if (previousMessages) {
          await timeline(person).getByText(previousMessages[i],{exact:true}).waitFor();
          assert.equal(await timeline(person).getByText(previousMessages[1-i],{exact:true}).count(),0);
        }
        const input = person.page.locator(editor);
        await input.fill(outgoing[i]);
        await input.press('Enter');
      }
      const expected = new Map(pair.map(([,p],i)=>[outgoing[i],p.bootstrap.desktop]));
      const deadline = Date.now()+30000;
      while (expected.size) {
        await wait('recipient received encrypted message',()=>friend.getMessageQueueSize()>0,Math.max(1,deadline-Date.now()));
        const received = await friend.waitForMessage();
        if (!received.body) continue; // Signal's initial profile key update
        const owner = expected.get(received.body);
        assert.ok(owner,'Unexpected or duplicated chat payload at shared recipient');
        assert.equal(received.source.aci,owner.aci,'wrong sender identity at recipient');
        assert.equal(received.source.deviceId,owner.deviceId,'wrong linked device at recipient');
        expected.delete(received.body);
      }
      previousMessages=incoming;
      mark(stage+' encrypted routing: both accounts opened their original recipient; the common receiver decrypted both replies with the intended linked-device identities');
    }

    await exercise(oldVersion);
    if (!update) return;
    assert.notEqual(oldVersion,nextVersion,'An unchanged Signal client cannot validate a version upgrade');
    const documents = new Map();
    async function checkWeb(id,stage) {
      await platformSelect(id);
      const urlPrefix = id===ids.web ? 'https://web.whatsapp.com/' : 'https://web.telegram.org/a/';
      const record = await wait('mounted web document',() => app.evaluate(({BrowserWindow},prefix)=>{
        const guest=BrowserWindow.getAllWindows()[0].contentView.children[0]?.webContents;
        if (!guest || !guest.getURL().startsWith(prefix)) return false;
        return {id:guest.id,pid:guest.getOSProcessId(),url:guest.getURL()};
      },urlPrefix));
      const page = await wait('web guest automation target',()=>app.context().pages().find(p=>p.url()===record.url));
      if (stage==='before') {
        // Place an editable marker only in this isolated browser profile. The
        // test validates document continuity and input, not platform login.
        await page.evaluate(label=>{
          const el=document.createElement('input');
          el.id='flyme-owned-update-input'; el.setAttribute('aria-label',label);
          Object.assign(el.style,{position:'fixed',top:'20px',left:'20px',zIndex:'2147483647'});
          document.body.append(el);
        },token);
        documents.set(id,record);
      } else assert.deepEqual(record,documents.get(id),'web document or renderer process replaced');
      const input = page.getByRole('textbox',{name:token,exact:true});
      await input.click();
      await input.press('End');
      const expected={before:'a',during:'ab',reopening:'abc',after:'abcd'}[stage];
      await input.press(expected.at(-1));
      assert.equal(await input.inputValue(),expected);
    }
    for (const id of [ids.web,ids.tg]) await checkWeb(id,'before');
    // A slow startup must leave the web guests usable even after the actual
    // files have been switched. Delay only the test clients' new handshakes.
    await app.evaluate(()=>{globalThis.switchTestReopening={released:false,waiting:[]};});
    await hostPage.getByTestId('nav-home').click();
    await hostPage.getByTestId('update-signal').click();
    let timer;
    try {
      await Promise.race([downloadStarted.promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('No component download after card click')),30000);})]);
      await hostPage.getByTestId('nav-workspace').click();
      for (const id of [ids.web,ids.tg]) await checkWeb(id,'during');
    } finally {clearTimeout(timer);releaseDownload.resolve();}
    try {
      await wait('reopening accounts from installed component',async()=>{
        const state=(await invoke('getState')).runtime.signalUpdate;
        if(state.phase==='error')throw Error(state.message);
        return state.phase==='reopening' && await app.evaluate(()=>globalThis.switchTestReopening.waiting.length>0);
      },180000);
      for (const id of [ids.web,ids.tg]) await checkWeb(id,'reopening');
      assert.equal((await invoke('getState')).runtime.signalUpdate.phase,'reopening');
    } finally {
      await app.evaluate(()=>{
        const gate=globalThis.switchTestReopening;
        gate.released=true;
        for(const bind of gate.waiting.splice(0))bind();
      });
    }
    await wait('Signal update completion',async()=>{
      const state=(await invoke('getState')).runtime.signalUpdate;
      if (state?.phase==='error') throw Error(state.message);
      return state && !state.busy && state.version===nextVersion;
    },240000);
    assert.equal(componentRequests,1);
    for (const id of [ids.web,ids.tg]) await checkWeb(id,'after');
    mark('A single Signal card click downloaded one candidate; WhatsApp and Telegram kept the same documents, renderer processes and editable text through download and a delayed restart of the updated Signal clients');
    for (const [id,person] of pair) {
      await platformSelect(id);
      const pid=await wait('replacement linked process',()=>app.evaluate((e,{id,old})=>{
        const reg=globalThis.switchTestBridge.registrations.get(id);
        return reg?.ready && reg.pid!==old && reg.pid;
      },{id,old:person.pid}));
      const port=Number(fs.readFileSync(path.join(person.dir,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0]);
      const browser=await pw.chromium.connectOverCDP('http://127.0.0.1:'+port);
      peers.push(browser);
      person.page=await wait('reopened original linked profile',()=>browser.contexts()[0].pages().find(p=>p.url().includes('background.html')));
      person.pid=pid;
      assert.equal(await processVersion(id,person),nextVersion);
      await row(person).waitFor();
    }
    await exercise(nextVersion);
    const state = await invoke('getState');
    assert.equal(state.accounts.find(a=>a.id===ids.closed).isOff,true);
    assert.equal(await app.evaluate(()=>globalThis.switchTestPackagedLaunch),undefined);
    await invoke('openAccount',{id:ids.closed});
    const production = await wait('production Signal.exe event bridge handshake',()=>app.evaluate((e,id)=>{
      const reg=globalThis.switchTestBridge.registrations.get(id),spawned=globalThis.switchTestPackagedLaunch;
      return reg?.ready && spawned?.pid===reg.pid && spawned;
    },ids.closed),90000);
    assert.equal(production.version,nextVersion);
    await wait('production login window embedded at original closed account tab',()=>{
      const native=ctx.nativeState(ctx.parent);
      return native.processes.some(p=>p.ProcessId===production.pid && p.ExecutablePath===production.exe)
        && native.windows.some(w=>w.pid===production.pid && w.visible);
    },45000);
    mark('A previously closed isolated account stayed closed during update and then opened the actual installed production Signal.exe in Flyme');
    results.upgrade={from:oldVersion,to:nextVersion,componentRequests,mockNetwork:true,oneReceiver:true};
  }
  async function close() {
    releaseDownload.resolve();
    if (server) await new Promise(resolve=>server.close(resolve));
  }
  return { contactName,useSharedContact,plan,run,close };
}
module.exports={createUpdateAcceptance};
