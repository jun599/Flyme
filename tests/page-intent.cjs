'use strict';
// Isolated Electron clicks with controlled renderer IPC receipts. No original,
// real profile, remote platform or message submission is used. Cancellation
// fixtures represent a request before its native dialog has opened.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {Store}=require('../src/core.cjs');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/page-intent');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),checks=[],errors=[],snapshots=[];
const sourceFiles=['src/renderer/app.js','src/main.cjs','src/preload.cjs'];
const hashes=()=>Object.fromEntries(sourceFiles.map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const sourceBefore=hashes();let app,page,guest,server,error='',passed=false;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn){let last;for(let i=0;i<240;i++){try{const result=await fn();if(result)return result;}catch(e){last=e;}await wait(50);}throw last||Error('page intent fixture timed out');}
const state=()=>page.evaluate(()=>free.invoke('getState'));
const nav=name=>page.locator('.nav-item[data-page="'+name+'"]');
async function settle(){await page.evaluate(async()=>{await syncView();await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});}
async function visible(pageName){await until(()=>page.evaluate(name=>currentPage===name&&!document.querySelector('#page-'+name).hidden,pageName));}
async function stable(pageName,label){await settle();const snapshot=await page.evaluate(()=>({currentPage,modalOpen:document.querySelector('#modal').open,pages:Object.fromEntries([...document.querySelectorAll('.page')].map(element=>[element.id,{hidden:element.hidden,active:element.classList.contains('active')}]))}));assert.equal(snapshot.currentPage,pageName);assert.equal(snapshot.pages['page-'+pageName].hidden,false);assert.equal(snapshot.pages['page-'+pageName].active,true);snapshots.push({label,...snapshot});}
async function aligned(platform,id,label){
  await settle();
  await until(()=>page.evaluate(({platform,id})=>currentPage==='workspace'&&activePlatformFamily===platform&&state.selectedId===id&&state.currentPlatform===platform&&currentView.accountId===id,{platform,id}));
  const main=await state(),renderer=await page.evaluate(()=>({selectedId:state.selectedId,currentPlatform:state.currentPlatform,activePlatformFamily,currentViewAccountId:currentView.accountId,currentViewId:currentView.viewId,currentViewURL:currentView.url}));
  assert.equal(main.selectedId,id);assert.equal(main.currentPlatform,platform);assert.equal(renderer.selectedId,main.selectedId);assert.equal(renderer.currentPlatform,main.currentPlatform);assert.equal(renderer.currentViewAccountId,main.selectedId);assert.equal(renderer.activePlatformFamily,platform);
  const mounted=await until(async()=>{const views=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].contentView.children.filter(view=>view.webContents).map(view=>({id:view.webContents.id,url:view.webContents.getURL()})));return views.some(view=>view.id===renderer.currentViewId)?views:null;});assert.equal(mounted.length,1);assert.equal(mounted[0].id,renderer.currentViewId);
  snapshots.push({label,main:{selectedId:main.selectedId,currentPlatform:main.currentPlatform},renderer,mounted});
}
async function arm(action,{synthetic=false,fail=false}={}){
  await settle();
  await page.evaluate(({action,synthetic,fail})=>{
    window.__pageIntentGate={action,synthetic,fail,ready:false,done:false,taken:false};
  },{action,synthetic,fail});
}
const ready=()=>until(()=>page.evaluate(()=>window.__pageIntentGate.ready));
async function release(){await page.evaluate(()=>window.__pageIntentGate.release());await until(()=>page.evaluate(()=>window.__pageIntentGate.done));}
function pass(label){checks.push(label);console.log('PASS '+label);}

(async()=>{
  server=http.createServer((request,response)=>{response.setHeader('Content-Type','text/html; charset=utf-8');response.end('<!doctype html><title>Public local page intent fixture</title><h1>Public local page intent fixture</h1><input id="draft">');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const endpoint='http://127.0.0.1:'+server.address().port+'/page-intent-fixture';
  const store=new Store(path.join(profile,'state.json'));store.saveAccount({platform:'demo',name:'Public page intent fixture'});store.saveAccount({platform:'custom',name:'Public loopback page intent fixture',url:endpoint});store.mutate('selectPlatform',{platform:'demo'});store.saveSettings({helperStyle:'page',messageSound:false,messageNotice:'off'});
  const accountIds=Object.fromEntries(store.state.accounts.map(account=>[account.platform,account.id]));
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env,timeout:25000});page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',event=>errors.push(event.message));await page.getByTestId('platform-demo').waitFor();assert.equal(path.resolve((await state()).runtime.dataDir),profile);
  await page.evaluate(()=>{
    window.__pageIntentOriginalInvoke=invoke;window.__pageIntentCalls=[];
    invoke=async(action,input)=>{
      window.__pageIntentCalls.push({action,...(action==='confirmChatSend'?{chatAction:input.action}:{})});
      const gate=window.__pageIntentGate;
      if(!gate||gate.action!==action||gate.taken)return window.__pageIntentOriginalInvoke(action,input);
      gate.taken=true;let result,failure;
      if(gate.synthetic){if(gate.fail)failure=Error('Public fixture cancellation failure');else result={ok:true};}
      else{try{result=await window.__pageIntentOriginalInvoke(action,input);}catch(error){failure=error;}}
      gate.selection={selectedId:result?.selectedId,currentPlatform:result?.currentPlatform};gate.ready=true;await new Promise(resolve=>gate.release=resolve);
      try{if(failure)throw failure;return result;}finally{gate.done=true;}
    };
  });
  for(const target of ['settings','about','ai']){
    await nav('home').click();await visible('home');await arm('selectPlatform');
    await page.locator('[data-platform-family="demo"]').click();await ready();
    await nav(target).click();await visible(target);
    await release();await stable(target,'delayed-platform-to-'+target);assert.equal(await page.locator('#modal').evaluate(element=>element.open),false);
    await page.screenshot({path:path.join(output,'platform-to-'+target+'.png')});pass('real-sidebar-platform-then-'+target+'-stays-after-actual-selection-IPC-receipt');
  }
  for(const [older,latest]of [['demo','custom'],['custom','demo']]){
    await nav('home').click();await visible('home');await arm('selectPlatform');await page.locator('[data-platform-family="'+older+'"]').click();await ready();
    const held=await page.evaluate(()=>window.__pageIntentGate.selection);assert.equal(held.selectedId,accountIds[older]);assert.equal(held.currentPlatform,older);assert.equal((await state()).selectedId,accountIds[older]);
    await page.locator('[data-platform-family="'+latest+'"]').click();await visible('workspace');await aligned(latest,accountIds[latest],'new-platform-before-old-receipt-'+older+'-to-'+latest);
    await release();await stable('workspace','old-selection-receipt-'+older+'-to-'+latest);await aligned(latest,accountIds[latest],'new-platform-after-old-receipt-'+older+'-to-'+latest);
    pass('two-platforms-'+older+'-then-'+latest+'-keep-main-renderer-view-and-filter-aligned-after-old-receipt');
  }
  await page.evaluate(()=>invoke('saveSettings',{helperStyle:'panel'}));await nav('home').click();await visible('home');await arm('selectPlatform');await page.locator('[data-platform-family="demo"]').click();await ready();await nav('ai').click();await visible('ai');await release();await stable('ai','delayed-platform-to-docked-ai');assert.equal(await page.locator('#page-workspace').isVisible(),true);pass('docked-AI-keeps-workspace-visible-and-retains-latest-page');
  await nav('workspace').click();await visible('workspace');await arm('showView');
  await nav('settings').click();await ready();await nav('workspace').click();await visible('workspace');
  await release();await stable('workspace','delayed-show-view');pass('settings-awaiting-showView-cannot-overwrite-later-workspace-click');

  guest=await until(()=>app.context().pages().find(candidate=>candidate!==page&&candidate.url().includes('/demo.html')));
  const draft='Public fixture draft retained without submission';await guest.locator('#message').fill(draft);
  for(const fail of [false,true]){
    await nav('workspace').click();await visible('workspace');await arm('confirmChatSend',{synthetic:true,fail});
    await page.evaluate(()=>{chatRequest={requestId:'public-page-intent-cancel',accountId:state.selectedId};modalActive=false;});
    await nav('settings').click();await ready();assert.equal(await page.locator('#modal').evaluate(element=>element.open),false);
    await nav('about').click();await visible('about');await release();await stable('about',fail?'delayed-cancel-error':'delayed-cancel-success');
    assert.equal(await page.evaluate(()=>chatRequest),null);assert.equal(await guest.locator('#message').inputValue(),draft);
    if(fail)assert.match(await page.locator('#toast').innerText(),/Public fixture cancellation failure/);
    pass('pre-dialog-synthetic-cancel-'+(fail?'failure-visible':'success')+'-retains-latest-real-click-and-guest-draft');
  }
  const chatActions=await page.evaluate(()=>window.__pageIntentCalls.filter(call=>call.action==='confirmChatSend').map(call=>call.chatAction));assert.deepEqual(chatActions,['cancel','cancel']);
  const guestMessages=await guest.locator('#messages').innerText();assert.equal(guestMessages.includes(draft),false);
  await page.evaluate(()=>{invoke=window.__pageIntentOriginalInvoke;delete window.__pageIntentOriginalInvoke;delete window.__pageIntentGate;delete window.__pageIntentCalls;});
  assert.deepEqual(errors,[]);assert.deepEqual(hashes(),sourceBefore);passed=true;
})().catch(e=>{error=e.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app)await app.close().catch(()=>{});
  if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,snapshots,sourceBefore,sourceAfter:hashes(),profile,realDataTouched:false,originalExecuted:false,messageSubmitted:false,selectionReceipt:'actual main IPC result held in renderer',cancellationReceipt:'synthetic success/failure for pre-dialog pending request; no guest send or real platform request'},null,2));
  console.log(JSON.stringify({passed,checks,output}));
});
