'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const { Store }=require('../src/core.cjs');
const {writeProfileMarker}=require('../src/profile-continuity.cjs');
let pw;
try { pw=require('playwright'); }
catch { pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'); }

// Exercise the production BrowserWindow and real renderer exits with isolated accounts.
// Local markers stand in for persistent web storage; no real credentials are involved.
const root=path.resolve(__dirname,'..');
const output=fs.mkdtempSync(path.join(root,'output/web-recovery-'));
const profile=path.join(output,'profile'),checks=[];
let requestGate, documentNumber=0;
const server=http.createServer(async (request,response)=>{
  if(requestGate?.url===request.url){
    const gate=requestGate;
    gate.received();
    await gate.release;
  }
  response.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});
  response.end('<html data-generation="'+(++documentNumber)+'"><title>Public local recovery page</title><input placeholder="Public local page"></html>');
});
let app,desktop;

async function activeGuest(id) {
  return app.evaluate(({BrowserWindow},accountId)=>{
    const view=BrowserWindow.getAllWindows()[0].contentView.children.find(v=>v.webContents);
    if(!view||!view.webContents.session.storagePath.endsWith('free-rebuild-'+accountId))return null;
    return {id:view.webContents.id,pid:view.webContents.getOSProcessId(),storage:view.webContents.session.storagePath};
  },id);
}
async function waitForGuest(id,previousPid) {
  for(let i=0;i<200;i++){
    const guest=await activeGuest(id);
    if(guest?.pid>0&&guest.pid!==previousPid){
      const loaded=await app.evaluate(({webContents},viewId)=>webContents.fromId(viewId)?.getTitle()==='Public local recovery page'&&!webContents.fromId(viewId).isLoading(),guest.id);
      if(loaded)return guest;
    }
    await new Promise(resolve=>setTimeout(resolve,50));
  }
  throw Error('Isolated account failed to restore a responsive renderer');
}
const marker=guest=>app.evaluate(({webContents},id)=>webContents.fromId(id).executeJavaScript('localStorage.getItem("public-marker")'),guest.id);

async function checkGuestMenuRefresh(accountId, guest){
  const oldDocument=await app.evaluate(({webContents},id)=>webContents.fromId(id).executeJavaScript('document.documentElement.dataset.generation'),guest.id);
  const start=Date.now();
  await app.evaluate(async({webContents,Menu},id)=>{
    const wc=webContents.fromId(id),popup=Menu.prototype.popup;
    await wc.executeJavaScript('setTimeout(()=>{const end=performance.now()+12000;while(performance.now()<end){}},0);true');
    await new Promise(resolve=>setTimeout(resolve,150));
    let refresh;
    try{
      Menu.prototype.popup=function(){refresh=this.items.find(item=>item.label==='刷新');};
      wc.emit('context-menu',{}, {selectionText:'',isEditable:false});
    }finally{Menu.prototype.popup=popup;}
    if(!refresh)throw Error('The guest context menu did not provide Refresh');
    refresh.click();
  },guest.id);
  const next=await waitForGuest(accountId,guest.pid);
  const doc=await app.evaluate(({webContents},id)=>webContents.fromId(id).executeJavaScript('document.documentElement.dataset.generation'),next.id);
  assert.notEqual(doc,oldDocument);
  assert.equal(next.storage,guest.storage);
  assert.equal(await marker(next),'saved');
  assert.ok(Date.now()-start<11500,'menu recovery must not wait for the stalled script to finish');
}

async function checkBackgroundRefresh(selected,background){
  let received,release;
  const requested=new Promise(resolve=>{received=resolve;});
  requestGate={url:'/whatsapp',received,release:new Promise(resolve=>{release=resolve;})};
  let completed=false,timer;
  const refresh=desktop.evaluate(()=>free.invoke('accountAction',{command:'reloadAll',platform:'whatsapp'}));
  const settled=refresh.then(value=>({value}),error=>({error})).finally(()=>{completed=true;});
  try{
    await Promise.race([requested,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('No background account reload request')),10000);})]);
    await new Promise(resolve=>setTimeout(resolve,150));
    assert.equal(completed,false,'batch success must wait for the requested document to respond');
    assert.equal((await activeGuest(selected.id)).id,selected.viewId);
  }finally{requestGate=null;clearTimeout(timer);release();}
  const result=await settled;
  if(result.error)throw result.error;
  assert.deepEqual(result.value.failures,[]);
  assert.equal(result.value.refreshed,1);
  assert.equal((await activeGuest(selected.id)).id,selected.viewId);
  const restored=await app.evaluate(async({webContents},id)=>{
    const wc=webContents.getAllWebContents().find(w=>w.session.storagePath?.endsWith('free-rebuild-'+id));
    return wc?.executeJavaScript('localStorage.getItem("public-marker")');
  },background.id);
  assert.equal(restored,'saved');
}
async function openWorkbench(env){
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});
  desktop=await app.firstWindow();
  desktop.setDefaultTimeout(15000);
  assert.equal(path.resolve((await desktop.evaluate(()=>free.invoke('getState'))).runtime.dataDir),profile);
  await desktop.getByTestId('nav-workspace').click();
}
async function checkMissingProfile(env,account,other){
  const partitions=path.join(profile,'browser','Partitions');
  const partition=path.resolve(partitions,'free-rebuild-'+account.id);
  const parked=path.resolve(output,'saved-isolated-partition');
  assert.equal(fs.realpathSync.native(partition).toLowerCase(),partition.toLowerCase());
  assert.equal(path.dirname(partition),partitions);
  assert.equal(path.dirname(parked),output);
  assert.equal(path.dirname(output),path.join(root,'output'));
  assert.equal(fs.existsSync(parked),false);
  // The synthetic page cannot authenticate to WhatsApp. Seed only the host's
  // public continuity marker, exactly as if this fixture had previously signed in.
  const file=path.join(profile,'state.json');
  const snapshot=JSON.parse(fs.readFileSync(file,'utf8'));
  const expected=randomUUID();
  snapshot.accounts.find(a=>a.id===account.id).profileMarker=expected;
  writeProfileMarker(partition,expected);
  fs.writeFileSync(file,JSON.stringify(snapshot));
  fs.renameSync(partition,parked);
  try{
    await openWorkbench(env);
    await desktop.evaluate(id=>free.invoke('selectAccount',{id}),account.id);
    await desktop.waitForFunction(async id=>(await free.invoke('getState')).runtime.accountStates[id].state==='error',account.id);
    const errorBanner=desktop.locator('#view-error');
    await errorBanner.waitFor({state:'visible'});
    assert.match(await errorBanner.innerText(),/浏览器资料/);
    assert.equal(await activeGuest(account.id),null);
    assert.equal(fs.existsSync(partition),false,'opening a protected missing partition must not create a blank replacement');
    await desktop.evaluate(id=>free.invoke('selectAccount',{id}),other.id);
    assert.equal(await marker(await waitForGuest(other.id)),'saved');
    checks.push('missing protected profile stops before Chromium can create a replacement; another account stays available');
  }finally{
    if(app){await app.close();app=null;}
    if(!fs.existsSync(partition))fs.renameSync(parked,partition);
  }
  await openWorkbench(env);
  await desktop.evaluate(id=>free.invoke('selectAccount',{id}),account.id);
  assert.equal(await marker(await waitForGuest(account.id)),'saved');
  checks.push('restoring the original isolated partition reopens its previously stored page data');
}
async function run(){
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const store=new Store(path.join(profile,'state.json')),accounts=[];
  for(const platform of ['whatsapp','telegram-z','telegram-k']){
    store.saveAccount({platform,name:platform,url:'http://127.0.0.1:'+server.address().port+'/'+platform});
    accounts.push({platform,id:store.state.selectedId});
  }
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};
  for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];
  await openWorkbench(env);
  let last;
  for(const {platform,id} of accounts){
    await desktop.evaluate(id=>free.invoke('selectAccount',{id}),id);
    const before=await waitForGuest(id);
    await app.evaluate(({webContents},viewId)=>webContents.fromId(viewId).executeJavaScript('localStorage.setItem("public-marker","saved")'),before.id);
    await app.evaluate(({webContents},viewId)=>webContents.fromId(viewId).forcefullyCrashRenderer(),before.id);
    const after=await waitForGuest(id,before.pid);
    assert.equal(after.id,before.id);assert.equal(after.storage,before.storage);assert.equal(await marker(after),'saved');
    checks.push(platform+' crash restores same view and stored marker');
    let latest=after;
    if(platform==='telegram-z'){
      await app.evaluate(({webContents},viewId)=>webContents.fromId(viewId).executeJavaScript('window.publicRefreshStarted=false;navigator.serviceWorker.getRegistrations=()=>{window.publicRefreshStarted=true;return new Promise(()=>{});};true'),before.id);
      const old=desktop.evaluate(id=>free.invoke('navigate',{command:'reload',accountId:id}),id).then(()=>'',error=>error.message);
      await app.evaluate(async({webContents},id)=>{
        const wc=webContents.fromId(id);
        for(let i=0;i<100;i++){if(await wc.executeJavaScript('window.publicRefreshStarted'))return;await new Promise(resolve=>setTimeout(resolve,20));}
        throw Error('The original refresh never entered the stalled page');
      },before.id);
      await desktop.evaluate(id=>free.invoke('selectAccount',{id}),accounts[0].id);
      await desktop.evaluate(id=>free.invoke('selectAccount',{id}),id);
      const result=await desktop.evaluate(id=>free.invoke('navigate',{command:'reload',accountId:id}),id);
      assert.equal(result.refreshMode,'recreated');
      assert.match(await old,/网页已变化/);
      const rebuilt=await waitForGuest(id);
      assert.notEqual(rebuilt.id,before.id);assert.equal(rebuilt.storage,before.storage);assert.equal(await marker(rebuilt),'saved');
      checks.push('telegram-z stalled Service Worker recreates only the original account');
      checks.push('switching away and back cancels only the obsolete pending refresh');
      latest=rebuilt;
    }else{
      // A bounded busy loop represents a renderer which cannot service page JS.
      await app.evaluate(({webContents},id)=>{
        const wc=webContents.fromId(id);
        void wc.executeJavaScript('setTimeout(()=>{const end=performance.now()+12000;while(performance.now()<end){}},0);true').catch(()=>{});
      },after.id);
      await new Promise(resolve=>setTimeout(resolve,250));
      const start=Date.now();
      const result=await desktop.evaluate(id=>free.invoke('navigate',{command:'reload',accountId:id}),id);
      assert.equal(result.refreshMode,'recreated');latest=await waitForGuest(id);
      assert.notEqual(latest.id,after.id);assert.equal(latest.storage,after.storage);assert.equal(await marker(latest),'saved');
      assert.ok(Date.now()-start<11500,'recovery must complete while the old thread is still blocked');
      checks.push(platform+' manual refresh while renderer is blocked restores same profile');
      if(platform==='whatsapp'){
        await checkGuestMenuRefresh(id,latest);
        checks.push('WhatsApp guest context menu restores a blocked page using the same saved partition');
        latest=await waitForGuest(id);
      }
    }
    last={id,viewId:latest.id,pid:latest.pid};
  }
  await checkBackgroundRefresh(last,accounts[0]);
  checks.push('platform refresh waits for the background page and keeps the current account on screen');
  const shellPid=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.getOSProcessId());
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
  await app.evaluate(async({BrowserWindow},oldPid)=>{
    const wc=BrowserWindow.getAllWindows()[0].webContents;
    for(let i=0;i<200;i++){
      if(wc.getOSProcessId()>0&&wc.getOSProcessId()!==oldPid&&!wc.isLoading()&&!wc.isCrashed())return;
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw Error('Desktop did not recover');
  },shellPid);
  const preserved=await app.evaluate(async({webContents},{viewId})=>{
    const wc=webContents.fromId(viewId);
    return {pid:wc.getOSProcessId(),marker:await wc.executeJavaScript('localStorage.getItem("public-marker")')};
  },last);
  assert.equal(preserved.pid,last.pid);assert.equal(preserved.marker,'saved');
  assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('window.free.invoke("getState").then(s=>s.accounts.length)')),3);
  checks.push('shell crash restores its bridge and preserves existing guest process');
  await app.evaluate(({BrowserWindow,dialog})=>{
    const wc=BrowserWindow.getAllWindows()[0].webContents;
    const original=dialog.showMessageBox.bind(dialog);
    global.__publicHangCheck={requested:false,pid:wc.getOSProcessId()};
    dialog.showMessageBox=(owner,options)=>{
      if(options?.title!=='Flyme 工作台无响应')return original(owner,options);
      global.__publicHangCheck.requested=true;
      return Promise.resolve({response:1});
    };
    wc.executeJavaScript('setTimeout(()=>{const end=performance.now()+35000;while(performance.now()<end){}},0);true').then(()=>{
      // Deliver the Chromium hang notification deterministically. The shell JS
      // itself really is blocked; only the native dialog response is simulated.
      setTimeout(()=>wc.emit('unresponsive'),100);
    });
  });
  await app.evaluate(async({BrowserWindow,webContents},{viewId,pid})=>{
    const shell=BrowserWindow.getAllWindows()[0].webContents,check=global.__publicHangCheck;
    for(let i=0;i<400;i++){
      if(check.requested&&!shell.isLoading()&&!shell.isCrashed()&&shell.getOSProcessId()>0&&shell.getOSProcessId()!==check.pid){
        if(webContents.fromId(viewId).getOSProcessId()!==pid)throw Error('Recovering shell also recreated chat');
        return;
      }
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw Error('Confirmed sustained shell hang did not recover');
  },last);
  checks.push('sustained shell JS stall restores only the shell after native confirmation');
  await app.close();app=null;
  await checkMissingProfile(env,accounts[0],accounts[2]);
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app)await app.close();
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  const result={passed:!process.exitCode,checks,output};
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
});
