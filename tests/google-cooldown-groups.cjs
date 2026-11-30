'use strict';

// Real Flyme hosts, account partitions and translation pipeline. Only the
// upstream Google HTTP response and the two WhatsApp documents are fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Store } = require('../src/core.cjs');

let playwright;
try { playwright = require('playwright'); }
catch { playwright = require(process.env.FREE_PLAYWRIGHT_PATH || 'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'); }

const root = path.resolve(__dirname, '..');
const base = path.join(root, 'output', 'google-cooldown-groups');
fs.mkdirSync(base, { recursive: true });
const output = fs.mkdtempSync(path.join(base, 'run-'));
const profile = path.join(output, 'profile');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = { passed: false, checks: [], output, externalMessagesSent: false, realAccountsUsed: false };
let app, desktop;

async function until(read, label, timeout = 20000) {
  const end = performance.now() + timeout;
  while (performance.now() < end) {
    const value = await read();
    if (value) return value;
    await wait(30);
  }
  throw Error('Timed out waiting for ' + label);
}
const trace = () => app.evaluate(() => globalThis.groupCooldown.trace);
function pass(label) {
  console.log('PASS ' + label);
  report.checks.push(label);
}
async function account(name, peer) {
  const previous = new Set(app.context().pages());
  await desktop.evaluate(({name,peer}) => free.invoke('saveAccount', {
    platform: 'whatsapp', name, url: 'https://web.whatsapp.com/group-' + peer,
    translation: { provider: 'google', incoming: true, outgoing: true, group: true, from: 'en', to: 'zh' }
  }), { name, peer });
  const id = await desktop.evaluate(async () => (await free.invoke('getState')).selectedId);
  await desktop.getByTestId('nav-workspace').click();
  const page = await until(() => app.context().pages().find(p => !previous.has(p) && p.url().endsWith('/group-' + peer)), name);
  await page.waitForFunction(() => !!window.fixture);
  await until(() => desktop.evaluate(({id,peer}) => currentView.accountId === id && currentView.conversationId === peer + '@g.us' && currentView.effectiveTranslation?.incoming && currentView.effectiveTranslation?.group, {id,peer}), name + ' group context');
  return { id, page, peer };
}
function append({page,peer}, label, history=false) {
  return page.evaluate(({peer,label,history}) => fixture.append(label, {
    remoteUser:peer, remoteServer:'g.us', timestamp:Math.floor(Date.now()/1000)+(history ? -86400 : 2),
    prepend:history
  }), {peer,label,history});
}
async function rendered({page}, id, label) {
  const value = page.locator('[data-id="'+id+'"] .hg-translate-res');
  await until(async () => (await value.allTextContents()).includes('群译 ' + label), label + ' translation in its source group');
}
async function select({id,peer}) {
  await desktop.locator('[data-select-account="'+id+'"] .account-tab-name').click();
  await until(() => desktop.evaluate(({id,peer}) => currentView.accountId===id && currentView.conversationId===peer+'@g.us', {id,peer}), 'selected native group');
}
async function run() {
  const seed = new Store(path.join(profile,'state.json'));
  seed.saveSettings({messageSound:false, messageNotice:'off', clientCloseType:2, historyTranslation:true});
  await seed.closeNavigation();
  const env = {...process.env, FREE_REBUILD_DATA_DIR:profile};
  for (const key of ['ELECTRON_RUN_AS_NODE','NODE_OPTIONS','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_METADATA_INSPECTION','FREE_REBUILD_READONLY_INSPECTION']) delete env[key];
  app = await playwright._electron.launch({executablePath:path.join(root,'runtime','electron.exe'),cwd:root,env,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  const html = fs.readFileSync(path.join(__dirname,'fixtures','wa-current.html'),'utf8');
  const setup = "identity();fixture.append('Current structure history',{timestamp:midnight-1});fixture.append('Own history',{own:true,timestamp:midnight-1});";
  assert.ok(html.includes(setup));
  await app.evaluate(({session,ipcMain,app}, {html,setup,profile}) => {
    if (app.getPath('userData') !== profile+'\\browser') throw Error('Expected isolated profile');
    const control = globalThis.groupCooldown = {trace:{requests:[],arrivals:[],blocked:[]}, releaseWarm:null, releaseProbe:null};
    const google = session.fromPartition('flyme-google-translation',{cache:false});
    const warm = new Promise(resolve => control.releaseWarm=resolve);
    control.resetProbe = () => {
      control.probe = new Promise(resolve => control.releaseProbe=resolve);
      delete control.trace.probeStarted;
      delete control.trace.limitedAt;
    };
    control.resetProbe();
    const install = ses => {
      ses.protocol.handle('https',async request => {
        const url = new URL(request.url);
        if (ses === google && url.origin==='https://translate.googleapis.com' && url.pathname==='/translate_a/single') {
          const label=url.searchParams.get('q');
          if (!label?.startsWith('Fixture group ')) throw Error('Unexpected Google text');
          const entry={label,start:Date.now()};
          control.trace.requests.push(entry);
          if (label.includes('healthy')) await warm;
          else if (label.endsWith('trigger') && !control.trace.limitedAt) {
            control.trace.limitedAt=Date.now(); entry.status=429; entry.end=control.trace.limitedAt;
            return new Response('',{status:429,headers:{'Retry-After':'4'}});
          } else if (!control.trace.probeStarted) {
            control.trace.probeStarted=Date.now();
            await control.probe;
          }
          entry.status=200; entry.end=Date.now();
          return Response.json([[['群译 '+label,label]]]);
        }
        if (ses!==google && url.origin==='https://web.whatsapp.com') {
          const peer=/^\/group-(90001|90002)$/.exec(url.pathname)?.[1];
          if (peer) return new Response(html.replace(setup,"identity('"+peer+"','g.us');"),{headers:{'content-type':'text/html;charset=utf-8'}});
          if (url.pathname==='/favicon.ico') return new Response(null,{status:204});
        }
        control.trace.blocked.push(url.origin+url.pathname);
        return new Response(null,{status:403});
      });
    };
    install(google);app.on('session-created', install);
    const original = ipcMain._invokeHandlers.get('free:chat:translate');
    ipcMain._invokeHandlers.set('free:chat:translate', function(event,payload) {
      control.trace.arrivals.push({label:payload.text,newArrival:payload.newArrival,group:payload.conversationType,when:Date.now()});
      return original.call(this,event,payload);
    });
  },{html,setup,profile});
  desktop = await app.firstWindow();
  await desktop.getByTestId('platform-demo').waitFor();
  const a=await account('Fixture group A','90001'), b=await account('Fixture group B','90002');
  const partitions=await app.evaluate(({webContents}) => webContents.getAllWebContents()
    .filter(contents=>contents.getURL().startsWith('https://web.whatsapp.com/group-'))
    .map(contents=>contents.session.storagePath));
  assert.equal(partitions.length,2);
  assert.equal(new Set(partitions).size,2,'expected independent persistent account sessions');
  assert.ok(partitions.every(directory=>directory && directory.startsWith(profile+path.sep)));
  const healthyA='Fixture group A healthy', healthyB='Fixture group B healthy';
  const [warmA,warmB]=await Promise.all([append(a,healthyA),append(b,healthyB)]);
  await until(async()=>(await trace()).requests.length===2,'concurrent requests for two groups before either response');
  await app.evaluate(()=>groupCooldown.releaseWarm());
  await Promise.all([rendered(a,warmA,healthyA),rendered(b,warmB,healthyB)]);
  pass('healthy groups reach the Google partition in parallel and render independent results');

  const trigger='Fixture group A trigger', background='Fixture group A backlog', foreground='Fixture group B foreground', next='Fixture group B next';
  await select(a);
  const triggerId=await append(a,trigger);
  const limitedAt=await until(async()=>(await trace()).limitedAt,'first 429');
  const backlogId=await append(a,background);
  await until(async()=>(await trace()).arrivals.some(x=>x.label===background),'background group request enters host');
  const frontId=await append(b,foreground), nextId=await append(b,next);
  await until(async()=>(await trace()).arrivals.some(x=>x.label===next),'both foreground requests submitted');
  const pending=await trace();
  for(const label of [background,foreground,next]){
    const arrival=pending.arrivals.find(v=>v.label===label);
    assert.equal(arrival?.group,'group',label);
    assert.equal(arrival.newArrival,true,label+' must be recognized as a live arrival');
  }
  assert.equal(pending.requests.length,3,'queued arrivals reached Google before the cooldown elapsed');
  // Change foreground only after all four incoming requests exist: a priority
  // captured when enqueuing would still favour the older messages in group A.
  await select(b);
  await until(async()=>(await trace()).probeStarted,'one probe after cooldown');
  await wait(300);
  const probing=await trace(), four=probing.requests[3];
  assert.ok(four.start-limitedAt>=3950,'server Retry-After was shortened');
  assert.equal(probing.requests.length,4,'more than one Google call started while probe outstanding');
  pass('four second Retry-After is shared across both accounts and only one probe starts at expiry');
  await app.evaluate(()=>groupCooldown.releaseProbe());
  await Promise.all([rendered(a,triggerId,trigger),rendered(a,backlogId,background),rendered(b,frontId,foreground),rendered(b,nextId,next)]);
  const final=await trace(), pendingOrder=final.requests.slice(3).map(r=>r.label);
  assert.deepEqual(pendingOrder.slice(0,2),[foreground,next],'foreground new arrivals must precede background backlog');
  for(const label of [trigger,background,foreground,next])assert.equal(final.requests.filter(r=>r.status===200&&r.label===label).length,1);
  assert.equal(final.requests.length,7);
  assert.equal((await b.page.evaluate(()=>fixture.sent)).length,0);
  assert.equal((await a.page.evaluate(()=>fixture.sent)).length,0);
  pass('current group arrivals outrank the older background group, with exactly one successful translation per message');

  // Both ordinary IPC lanes in B have old group history. A late current
  // arrival must be visible to the recovery scheduler without opening more
  // than one extra lane or dispatching more history during the cooldown.
  await app.evaluate(()=>groupCooldown.resetProbe());
  const before=final.requests.length, trigger2='Fixture group A saturated trigger';
  const trigger2Id=await append(a,trigger2);
  await until(async()=>(await trace()).limitedAt,'second group rate limit');
  const oldLabels=['Fixture group B history one','Fixture group B history two','Fixture group B history three'];
  const oldIds=[];
  for(const label of oldLabels)oldIds.push(await append(b,label,true));
  await until(async()=>(await trace()).arrivals.filter(x=>oldLabels.includes(x.label)).length===2,'two older group B IPCs parked');
  const fresh='Fixture group B live ahead of history', freshId=await append(b,fresh);
  await until(async()=>(await trace()).arrivals.some(x=>x.label===fresh&&x.newArrival),'bounded guest lane for a fresh foreground arrival',3000);
  const saturated=await trace();
  assert.equal(saturated.arrivals.filter(x=>oldLabels.includes(x.label)).length,2);
  assert.equal(saturated.requests.length,before+1,'no request leaves the second cooldown early');
  await until(async()=>(await trace()).probeStarted,'fresh message admitted when older IPCs occupy both ordinary lanes');
  assert.equal((await trace()).requests[before+1].label,fresh);
  await app.evaluate(()=>groupCooldown.releaseProbe());
  await Promise.all([rendered(a,trigger2Id,trigger2),rendered(b,freshId,fresh),...oldLabels.map((label,i)=>rendered(b,oldIds[i],label))]);
  const complete=await trace();
  assert.equal(complete.requests.length,before+6);
  assert.deepEqual(complete.blocked,[]);
  await desktop.screenshot({path:path.join(output,'current-group.png')});
  pass('with both foreground guest lanes occupied by history, only the new group arrival takes a third lane and probes ahead of all history');
  report.passed=true;
}
run().catch(error => {report.error=error.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app)try{report.trace=await trace();await app.close();}catch(error){report.cleanupError=error.message;report.passed=false;process.exitCode=1;}
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({passed:report.passed,checks:report.checks,output,error:report.error}));
});

