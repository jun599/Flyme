'use strict';
// Real production main/renderer/preloads; only authored WA documents and public
// fixture owner/models are used. Opening either UI must create or send nothing.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/tools-broadcast-entry');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),checks=[],errors=[],requests=[],blocked=[];
const sourceFiles=['package.json',...fs.readdirSync(path.join(root,'src'),{recursive:true}).filter(file=>fs.statSync(path.join(root,'src',file)).isFile()).map(file=>'src/'+file.replace(/\\/g,'/'))];
const hashes=()=>Object.fromEntries(sourceFiles.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')])),sourceBefore=hashes();
const fixture=fs.readFileSync(path.join(root,'tests/fixtures/wa-current.html'),'utf8').replace('</script>',`
localStorage.setItem('last-wid-md',JSON.stringify('70000001@c.us'));
fixture.nativeAttempts=0;fixture.nativeSends=[];
const jobTarget=Object.assign(headerChat,{canSend:true,formattedTitle:'Public fixture person',isSuspendedOrTerminated:()=>false});
const jobGroup=Object.assign(ownModel('120000-1','g.us'),{canSend:true,formattedTitle:'Public fixture group',groupMetadata:{},isSuspendedOrTerminated:()=>false});
const jobCollection={_models:[jobTarget,jobGroup]},jobListeners=new Map();
const jobSocket={state:'CONNECTED',hasSynced:true,on(name,fn){const list=jobListeners.get(name)||[];list.push(fn);jobListeners.set(name,list);},off(name,fn){jobListeners.set(name,(jobListeners.get(name)||[]).filter(value=>value!==fn));}};
const jobTextModule={sendTextMsgToChat:async(chat,text)=>{fixture.nativeAttempts++;fixture.nativeSends.push({uid:chat.__x_id._serialized,text});return{messageSendResult:'OK'};}},jobResults={SendMsgResult:{OK:'OK'}};
window.require=name=>{if(name==='WAWebChatCollection')return{ChatCollection:jobCollection};if(name==='WAWebSocketModel')return{Socket:jobSocket};if(name==='WAWebSendTextMsgChatAction')return jobTextModule;if(name==='WAWebSendMsgResultAction')return jobResults;throw Error('Unsupported public module '+name);};
</script>`);
let app,page,ordinary,pure,error='',passed=false;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label,timeout=18000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(e){last=e;}await wait(30);}throw last||Error(label+' timed out');}
const state=()=>page.evaluate(()=>free.invoke('getState')),jobs=()=>page.evaluate(()=>free.invoke('getMessageJobs'));
function pass(label){checks.push(label);console.log('PASS '+label);}
async function add(platform){
  const pages=new Set(app.context().pages());
  await page.evaluate(platform=>free.invoke('saveAccount',{platform,name:'Public '+platform}),platform);const id=(await state()).selectedId;
  await page.getByTestId('nav-workspace').click();const guest=await until(()=>app.context().pages().find(candidate=>candidate!==page&&!pages.has(candidate)&&candidate.url().startsWith('https://web.whatsapp.com/')),'new public '+platform+' guest');
  guest.on('pageerror',e=>errors.push(e.message));await guest.waitForFunction(()=>!!window.fixture);return{id,guest};
}
async function noTaskOrSend(){
  assert.deepEqual((await jobs()).jobs,[],'opening and closing the editor must not create a task');
  for(const record of [ordinary,pure].filter(Boolean))assert.deepEqual(await record.guest.evaluate(()=>({attempts:fixture.nativeAttempts,sends:fixture.nativeSends,nativeText:fixture.sent})),{attempts:0,sends:[],nativeText:[]});
}
async function toolsMenu(){
  const tool=ordinary.guest.getByRole('button',{name:'聊天工具',exact:true});await tool.waitFor();await tool.click();
  const items=ordinary.guest.getByRole('menuitem');await until(()=>items.first().isVisible(),'tools menu visible');
  assert.deepEqual(await items.allTextContents(),['群发工具','导出联系人','快速对话','全部已读']);return items.first();
}
async function editor(label){
  await page.locator('#message-job-form').waitFor();assert.equal(await page.locator('.message-jobs[data-kind=broadcast]').count(),1);
  assert.equal(await page.locator('[data-job-target][value="90001@lid"]').count(),1);assert.equal(await page.locator('[data-job-target][value="120000-1@g.us"]').count(),1);
  assert.equal(await page.locator('#message-job-form [name=title]').inputValue(),'');assert.equal(await page.locator('[data-job-text]').first().inputValue(),'');
  await noTaskOrSend();await page.screenshot({path:path.join(output,label+'.png')});await page.locator('#modal-close').click();await until(()=>page.locator('#modal').evaluate(node=>!node.open),'editor closed');await noTaskOrSend();
}
(async()=>{
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});
  await app.context().route('**/*',route=>{const request=route.request(),url=new URL(request.url());if(['file:','data:','blob:','about:'].includes(url.protocol))return route.continue();if(url.origin==='https://web.whatsapp.com'){requests.push({path:url.pathname,type:request.resourceType(),method:request.method()});assert.equal(request.method(),'GET');return route.fulfill({status:request.resourceType()==='document'?200:204,contentType:'text/html;charset=utf-8',body:request.resourceType()==='document'?fixture:''});}blocked.push(url.origin);return route.abort();});
  page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));await page.getByTestId('platform-demo').waitFor();ordinary=await add('whatsapp');await noTaskOrSend();
  const first=await toolsMenu();await ordinary.guest.screenshot({path:path.join(output,'ordinary-tools-menu.png')});await first.click();await editor('tools-pointer-editor');pass('ordinary-toolbar-first-item-is-original-mass-tool-and-real-pointer-opens-existing-production-broadcast-editor-without-task-or-send');
  const keyboard=await toolsMenu();await keyboard.focus();await keyboard.press('Enter');await editor('tools-keyboard-editor');pass('trusted-keyboard-opens-same-editor-and-close-returns-with-empty-task-list-and-zero-native-submissions');
  await page.locator('[data-select-account="'+ordinary.id+'"] .account-tab-name').click({button:'right'});await page.locator('#menu-local-more').click();await page.locator('#menu-broadcast').click();await editor('account-menu-editor');pass('existing-account-menu-and-toolbar-reuse-the-same-target-form-and-neither-starts-a-job');
  pure=await add('whatsapp-pure');await until(()=>page.evaluate(()=>currentView.chatStatus?.supported===true),'pure guest configured');
  assert.equal(await pure.guest.locator('#_fixed-my-tools').count(),0);assert.equal(await pure.guest.getByRole('menuitem',{name:'群发工具',exact:true}).count(),0);
  await page.locator('[data-select-account="'+pure.id+'"] .account-tab-name').click({button:'right'});await page.locator('#menu-local-more').click();assert.equal(await page.locator('#menu-broadcast').count(),0);await page.keyboard.press('Escape');await noTaskOrSend();pass('pure-variant-has-neither-toolbar-broadcast-entry-nor-account-menu-broadcast-action');
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);assert.deepEqual(hashes(),sourceBefore);passed=true;
})().catch(e=>{error=e.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app)try{await app.close();}catch(e){errors.push('own fixture app close failed: '+e.message);passed=false;process.exitCode=1;}
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,requests,blocked,sourceBefore,sourceAfter:hashes(),profile,originalExecuted:false,realDataTouched:false,realMessageSent:false,externalApiCalled:false},null,2)+'\n');console.log(JSON.stringify({passed,checks:checks.length,output}));
});
