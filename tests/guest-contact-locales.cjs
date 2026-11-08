'use strict';
// Production main + ContactStore/bridges + original sandboxed preloads. The
// exact-origin public fixture is fulfilled locally; no original app is run.
// First run without native flags. --native-only performs just the Chinese and English startup
// languages and four genuine Windows dialogs for root's CUA inspection. --native
// adds those dialogs to the full run; no dialog return value is mocked.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),vm=require('node:vm');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/guest-contact-locales');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),nativeOnly=process.argv.includes('--native-only'),nativeMode=nativeOnly||process.argv.includes('--native');fs.mkdirSync(profile);
const fixturePath=path.join(__dirname,'fixtures/s01-whatsapp.html'),fixture=fs.readFileSync(fixturePath,'utf8');
const originals=Object.fromEntries(JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures/guest-locale-literals.json'),'utf8')).entriesInOriginalOrder);
const keys=['取消','确定','添加备注','查看联系人跟进记录','联系人基本信息','备注','复制','复制联系人完整信息','点击复制','跟进记录','编辑','跟进信息，最多200字符','导出联系人','快速对话','全部已读','导出','联系人列表','群组列表','全选','请选择导出内容！'];
const tracked=['src/main.cjs','src/whatsapp-contacts-preload.cjs','src/whatsapp-export-preload.cjs',path.relative(root,fixturePath).replaceAll('\\','/')];
const hashes=()=>Object.fromEntries(tracked.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const locales=['zh-CN','en-US']; // Vietnamese-specific acceptance was cancelled by the user.
const sourceBefore=hashes(),checks=[],errors=[],blocked=[],requests=[],pids=[],geometry=[],backgroundPreferences=[],nativeDialogs=[],nativeMissing=[];
const scope={app:'whatsapp',ownerId:'70000001@c.us',peerId:'90001@lid',aliases:['90001@lid','190001@c.us']};
const {ContactStore}=require('../src/contact-store.cjs');
let app,page,passed=false,error='';
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,duration=15000){let last;for(let start=Date.now();Date.now()-start<duration;){try{const value=await fn();if(value)return value;}catch(e){last=e;}await wait(50);}throw last||Error('S01 fixture wait timed out');}
const state=()=>page.evaluate(()=>free.invoke('getState'));
const label=(locale,key)=>locale==='zh-CN'?key:originals[key][locale];
const notes=()=>new ContactStore(path.join(profile,'contact-notes.json')).read(scope);
function pass(name){checks.push(name);console.log('PASS '+name);}
function prepare(){
  assert.ok(fs.existsSync(path.join(root,'runtime/electron.exe')),'Bundled Electron is required');assert.equal(typeof pw._electron.launch,'function');
  assert.equal(new Set(keys).size,20);for(const key of keys){assert.equal(typeof originals[key]['en-US'],'string');assert.equal(typeof originals[key].vi,'string');}
  const scripts=[...fixture.matchAll(/<script>([\s\S]*?)<\/script>/g)];assert.equal(scripts.length,1);new vm.Script(scripts[0][1],{filename:fixturePath});
  for(const file of tracked.filter(file=>file.endsWith('.cjs')))new vm.Script(require('node:module').wrap(fs.readFileSync(path.join(root,file),'utf8')),{filename:file});
  pass('prepared-existing-Playwright-bundled-Electron-public-fixture-and-production-syntax-without-GUI');
}
async function launch(locale){
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION','FREE_CHAT_TEST_PROFILE'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env,timeout:25000});pids.push(app.process().pid);
  await app.evaluate(()=>{globalThis.__s01FetchBlocked=[];globalThis.fetch=(input)=>{globalThis.__s01FetchBlocked.push(String(typeof input==='string'?input:input?.url||input));return Promise.reject(new Error('S01 fixture disables API requests'));};});
  await app.context().route('**/*',route=>{const request=route.request(),url=new URL(request.url());if(['file:','data:','about:'].includes(url.protocol))return route.continue();if(url.origin==='https://web.whatsapp.com'){requests.push({origin:url.origin,type:request.resourceType(),method:request.method()});assert.equal(request.method(),'GET');return route.fulfill({status:request.resourceType()==='document'?200:204,contentType:'text/html;charset=utf-8',body:request.resourceType()==='document'?fixture:''});}blocked.push(url.origin);return route.abort('blockedbyclient');});
  page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));await page.getByTestId('platform-demo').waitFor();await until(()=>page.evaluate(()=>localeInitialized));
  assert.equal(path.resolve((await state()).runtime.dataDir),profile);assert.equal((await state()).runtime.readOnlyInspection,false);assert.equal(await page.locator('html').getAttribute('lang'),locale);await page.evaluate(()=>{window.__s01Views={};free.onView(value=>{if(value.accountId)window.__s01Views[value.accountId]=value;});});
}
async function shutdown(){
  // Disable only this run's fake accounts before restart, so no persisted WA
  // page can begin navigation before the next launch's route is installed.
  for(const account of (await state()).accounts)await page.evaluate(id=>free.invoke('saveAccount',{id,isOff:true}),account.id);
  blocked.push(...await app.evaluate(()=>globalThis.__s01FetchBlocked));const child=app.process();await app.evaluate(({app})=>app.quit());await until(()=>child.exitCode!==null);assert.equal(child.exitCode,0);app=null;
}
async function addGuest(name){
  const before=new Set(app.context().pages());await page.evaluate(name=>free.invoke('saveAccount',{platform:'whatsapp',name,translation:{incoming:false,outgoing:false,from:'en',to:'zh',group:false}}),name);const id=(await state()).selectedId;
  await page.getByTestId('nav-workspace').click();
  const guest=await until(()=>app.context().pages().find(candidate=>candidate!==page&&!before.has(candidate)&&!candidate.isClosed()));guest.setDefaultTimeout(12000);guest.on('pageerror',e=>errors.push(e.message));
  await guest.locator('.lw-contact-info-open-btn').waitFor();await guest.locator('#_fixed-my-tools').waitFor();assert.equal(new URL(guest.url()).origin,'https://web.whatsapp.com');
  assert.equal(await guest.evaluate(()=>typeof window.free),'undefined');assert.equal(await guest.evaluate(()=>{try{window.require('electron');return false;}catch{return true;}}),true);
  const viewId=await until(()=>page.evaluate(id=>window.__s01Views[id]?.viewId,id));const preference=await app.evaluate(({webContents},viewId)=>{const contents=webContents.fromId(viewId);if(!contents||contents.isDestroyed())throw Error('S01 current guest view is unavailable');return{viewId,backgroundThrottling:contents.getBackgroundThrottling()};},viewId);assert.equal(preference.backgroundThrottling,false);backgroundPreferences.push({accountId:id,...preference});
  return{id,guest};
}
async function measure(guest,locale,name,selectors){
  const result=await guest.evaluate(({name,selectors})=>({name,viewport:{width:innerWidth,height:innerHeight},nodes:selectors.flatMap(selector=>[...document.querySelectorAll(selector)].map(node=>{const r=node.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y);return{selector,text:node.textContent.trim(),left:r.left,top:r.top,width:r.width,height:r.height,scrollWidth:node.scrollWidth,clientWidth:node.clientWidth,hit:hit===node||node.contains(hit),visible:r.width>0&&r.height>0,inside:r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1};}))}),{name,selectors});
  geometry.push({locale,...result});for(const node of result.nodes){assert.ok(node.visible,`${locale} ${name} invisible ${node.selector}`);assert.ok(node.inside,`${locale} ${name} out of viewport ${node.selector}`);assert.ok(node.hit,`${locale} ${name} center hit blocked ${node.selector}`);assert.ok(node.scrollWidth<=node.clientWidth+2,`${locale} ${name} horizontally clipped ${node.selector}`);}
}
async function openPanel(guest){if(!await guest.locator('.lw-contact-info-wrap').count())await guest.locator('.lw-contact-info-open-btn').click();await guest.locator('.lw-contact-info-wrap').waitFor();}
async function protectedText(guest){
  assert.equal(await guest.locator('[data-testid="conversation-info-header-chat-title"]').textContent(),'确定');assert.equal(await guest.locator('[data-testid="selectable-text"]').textContent(),'添加备注');assert.equal(await guest.getByRole('textbox',{name:'Public fixture draft'}).innerText(),'快速对话');assert.equal(await guest.evaluate(()=>s01Fixture.sent),0);
}
async function contacts(guest,locale){
  assert.equal(await guest.locator('.lw-contact-info-open-btn').getAttribute('title'),label(locale,'查看联系人跟进记录'));
  const inline=guest.locator('#main>header .lw-mark-ipt');assert.equal(await inline.getAttribute('placeholder'),label(locale,'添加备注'));assert.equal(await inline.getAttribute('aria-label'),label(locale,'添加备注'));
  await inline.fill('备注');await guest.locator('#messages').click();await until(()=>notes().info.remarks==='备注');assert.equal(await inline.inputValue(),'备注');
  // The product has no explicit note Cancel. Reload while the draft is still
  // focused discards it without firing the trusted change/blur save boundary.
  await inline.fill('取消');await guest.reload({waitUntil:'domcontentloaded'});await guest.locator('.lw-contact-info-open-btn').waitFor();await until(async()=>await guest.locator('#main>header .lw-mark-ipt').inputValue()==='备注');assert.equal(notes().info.remarks,'备注');
  await openPanel(guest);const panel=guest.locator('.lw-contact-info-wrap');
  assert.equal(await panel.locator('.lw-contact-info-header-label').first().textContent(),label(locale,'联系人基本信息'));assert.equal(await panel.locator('.lw-contact-info-header-button.copy').textContent(),label(locale,'复制'));assert.equal(await panel.locator('.lw-contact-info-header-button.copy').getAttribute('title'),label(locale,'复制联系人完整信息'));assert.equal(await panel.locator('.lw-contact-info-form-item-copy').first().getAttribute('title'),label(locale,'点击复制'));
  assert.equal(await panel.locator('textarea[data-type="remarks"]').inputValue(),'备注');assert.equal(await panel.locator('textarea[data-type="remarks"]').getAttribute('placeholder'),label(locale,'备注，最多200字符'));
  const nick=panel.locator('textarea[data-type="nickName"]');await nick.fill('确定');await panel.locator('.lw-contact-info-header-label').first().click();await until(()=>notes().info.nickName==='确定');assert.equal(await panel.locator('.lw-contact-info-header-label').nth(1).textContent(),label(locale,'跟进记录'));
  await measure(guest,locale,'contact-panel',['.lw-contact-info-open-btn','.lw-contact-info-header-button.fold','.lw-contact-info-header-button.copy','.lw-contact-info-header-button.add']);await guest.screenshot({path:path.join(output,locale+'-contacts.png')});
  const add=panel.locator('.lw-contact-info-header-button.add'),recordText='跟进信息，最多200字符',initialCount=notes().records.length;assert.equal(await add.textContent(),'➕'+label(locale,'新增'));
  await add.click();let modal=guest.locator('.app-custom-modal[data-free-contacts]');await modal.waitFor();assert.equal(await modal.locator('textarea').getAttribute('placeholder'),label(locale,recordText));assert.equal(await modal.locator('h2').textContent(),label(locale,'添加跟进信息：'));assert.equal(await modal.locator('button').first().textContent(),label(locale,'取消'));assert.equal(await modal.locator('button').last().textContent(),label(locale,'确定'));
  await modal.locator('textarea').fill('取消');await modal.locator('.app-custom-modal-cancel-btn').click();assert.equal(await modal.count(),0);assert.equal(notes().records.length,initialCount);
  await add.click();modal=guest.locator('.app-custom-modal[data-free-contacts]');await modal.locator('textarea').fill(recordText);await measure(guest,locale,'follow-modal',['.app-custom-modal[data-free-contacts]']);
  // Children of the contact modal are intentionally unowned; measure those
  // actual buttons separately, and use trusted keyboard focus to submit.
  await measure(guest,locale,'follow-buttons',['.app-custom-modal[data-free-contacts] .app-custom-modal-cancel-btn','.app-custom-modal[data-free-contacts] .app-custom-modal-confirm-btn']);await modal.locator('.app-custom-modal-confirm-btn').focus();await guest.keyboard.press('Enter');await until(()=>notes().records.length===initialCount+1);assert.equal(notes().records[0].followText,recordText);
  const row=panel.locator('.lw-contact-record-item').first();assert.equal(await row.locator('[data-type="edit"]').textContent(),label(locale,'编辑'));assert.equal(await row.locator('[data-type="remove"]').textContent(),label(locale,'移除'));
  await row.locator('[data-type="edit"]').click();modal=guest.locator('.app-custom-modal[data-free-contacts]');assert.equal(await modal.locator('textarea').inputValue(),recordText);assert.equal(await modal.locator('h2').textContent(),label(locale,'编辑跟进记录:'));await modal.locator('textarea').fill('取消');await modal.locator('.app-custom-modal-cancel-btn').click();assert.equal(notes().records[0].followText,recordText);
  await row.locator('[data-type="edit"]').click();await guest.locator('.app-custom-modal[data-free-contacts] textarea').fill('确定');await guest.locator('.app-custom-modal[data-free-contacts] .app-custom-modal-confirm-btn').click();await until(()=>notes().records[0].followText==='确定');
  await row.locator('[data-type="remove"]').click();assert.equal(await guest.locator('.lw-popup-message').textContent(),label(locale,'确定移除该条记录？'));assert.equal(await guest.locator('.lw-popup-btn-cancel').textContent(),label(locale,'取消'));await guest.locator('.lw-popup-btn-cancel').click();assert.equal(notes().records.length,initialCount+1);
  await protectedText(guest);await guest.screenshot({path:path.join(output,locale+'-follow-record.png')});
  // Read again through a fresh production guest document, in addition to the
  // independent on-disk ContactStore read above.
  await guest.reload({waitUntil:'domcontentloaded'});await guest.locator('.lw-contact-info-open-btn').waitFor();await openPanel(guest);await until(async()=>await guest.locator('.lw-contact-info-wrap textarea[data-type="remarks"]').inputValue()==='备注');assert.equal(await guest.locator('.lw-contact-record-item-content').first().textContent(),'确定');
  await guest.keyboard.press('Escape');await until(async()=>await guest.locator('.lw-contact-info-wrap').count()===0);
  pass(locale+'-production-note-blur-save-reload-discard-follow-add-edit-cancel-save-delete-cancel-and-persisted-reread-user-keys-unchanged');
}
async function openExport(guest,locale){
  const tool=guest.getByRole('button',{name:'聊天工具',exact:true});await tool.focus();await guest.keyboard.press('Enter');
  const menu=guest.getByRole('menuitem',{name:label(locale,'导出联系人'),exact:true});await menu.waitFor();assert.equal(await guest.getByRole('menuitem',{name:label(locale,'快速对话'),exact:true}).count(),1);assert.equal(await guest.getByRole('menuitem',{name:label(locale,'全部已读'),exact:true}).count(),1);
  await measure(guest,locale,'tools-menu',['#_fixed-my-tools','.fn-floating-menu-item']);await menu.focus();await guest.keyboard.press('Enter');const modal=guest.getByRole('dialog',{name:label(locale,'导出'),exact:true});await modal.waitFor();return modal;
}
async function exportUI(guest,locale){
  let modal=await openExport(guest,locale);assert.equal(await modal.locator('.app-custom-modal-close-btn').getAttribute('aria-label'),'关闭导出');assert.deepEqual(await modal.locator('.download .label-item span').allTextContents(),keys);
  assert.deepEqual(await modal.locator('.download .label').evaluateAll(nodes=>nodes.map(node=>node.childNodes[0].textContent)),['联系人列表','群组列表'].map(key=>label(locale,key)+'：'));assert.deepEqual(await modal.locator('.download .label label span').allTextContents(),[label(locale,'全选'),label(locale,'全选')]);
  assert.equal(await modal.locator('.app-custom-modal-cancel-btn').textContent(),label(locale,'取消'));assert.equal(await modal.locator('.app-custom-modal-confirm-btn').textContent(),label(locale,'确定'));
  await modal.locator('.alluser').check();assert.equal(await modal.locator('.form-item-row.line .label-item input:checked').count(),10);assert.equal(await modal.locator('.form-item-row:not(.line) .label-item input:checked').count(),0);await modal.locator('.all').check();assert.equal(await modal.locator('.label-item input:checked').count(),20);await modal.locator('.alluser').uncheck();assert.equal(await modal.locator('.label-item input:checked').count(),10);await modal.locator('.all').uncheck();
  const alert=guest.waitForEvent('dialog'),clicking=modal.locator('.app-custom-modal-confirm-btn').click();const dialog=await alert;assert.equal(dialog.type(),'alert');assert.equal(dialog.message(),label(locale,'请选择导出内容！'));await dialog.accept();await clicking;assert.equal(await modal.count(),1);
  await measure(guest,locale,'export-modal',['.app-custom-modal[data-free-contact-export] .app-custom-modal-close-btn','.app-custom-modal[data-free-contact-export] .app-custom-modal-cancel-btn','.app-custom-modal[data-free-contact-export] .app-custom-modal-confirm-btn','.download .label']);await guest.screenshot({path:path.join(output,locale+'-export.png')});
  await modal.locator('.app-custom-modal-cancel-btn').click();assert.equal(await modal.count(),0);modal=await openExport(guest,locale);await guest.keyboard.press('Escape');assert.equal(await modal.count(),0);
  // The two remaining unmatched labels belong to quick-chat. Open and close
  // only; never fill or submit its form, so no native platform action is made.
  await guest.getByRole('button',{name:'聊天工具',exact:true}).focus();await guest.keyboard.press('Enter');await guest.getByRole('menuitem',{name:label(locale,'快速对话'),exact:true}).click();const quick=guest.getByRole('dialog',{name:'快速对话',exact:true});await quick.waitFor();assert.equal(await quick.locator('label').evaluate(node=>node.childNodes[0].textContent),'请填写联系人：');assert.equal(await quick.getByRole('button',{name:'关闭快速对话',exact:true}).getAttribute('aria-label'),'关闭快速对话');await quick.getByRole('button',{name:'关闭快速对话',exact:true}).click();assert.equal(await quick.count(),0);await protectedText(guest);
  pass(locale+'-production-export-two-columns-all-empty-native-JS-alert-cancel-Escape-menu-keyboard-and-untranslated-20-candidate-keys');
}
async function nativeExport(guest,locale){
  if(!nativeMode){nativeMissing.push(locale+' actual Windows save dialog cancel/save and CSV bytes');return;}
  const target=path.join(output,locale+'-contacts.csv'),abortFile=path.join(output,'native-abort');assert.ok(!fs.existsSync(target));
  let guestError='';const unexpectedDialog=dialog=>{guestError='Unexpected '+dialog.type()+': '+dialog.message();dialog.dismiss().catch(error=>{guestError+='; dismiss failed: '+error.message;});};
  guest.on('dialog',unexpectedDialog);
  try{for(const phase of ['cancel','save']){
    await app.evaluate(({dialog,BrowserWindow},{output,locale,phase,target})=>{
      if(!globalThis.__s01OriginalSaveDialog)globalThis.__s01OriginalSaveDialog=dialog.showSaveDialog;
      globalThis.__s01NativeResponse=null;dialog.showSaveDialog=async(parent,options)=>{
        if(!(parent instanceof BrowserWindow)||parent.isDestroyed())throw Error('S01 native parent is not the production fixture window');
        const capture={phase,locale,pid:process.pid,parentId:parent.id,parentHandle:parent.getNativeWindowHandle().readUInt32LE(0),parentWebContentsId:parent.webContents.id,title:options.title,defaultPath:options.defaultPath,expectedSavePath:target,profile:process.env.FREE_REBUILD_DATA_DIR};
        try{
          const fixtureFs=process.getBuiltinModule('fs'),fixturePath=process.getBuiltinModule('path');
          for(const name of ['native-request.json','native-request-'+locale+'-'+phase+'.json'])fixtureFs.writeFileSync(fixturePath.join(output,name),JSON.stringify(capture,null,2));console.log('S01_NATIVE_PENDING '+JSON.stringify(capture));parent.show();parent.focus();
          const result=await Reflect.apply(globalThis.__s01OriginalSaveDialog,dialog,[parent,options]);globalThis.__s01NativeResponse={...capture,canceled:result.canceled,filePath:result.filePath||''};return result;
        }catch(error){globalThis.__s01NativeResponse={...capture,error:error.message};throw error;}
      };
    },{output,locale,phase,target});
    const modal=await openExport(guest,locale);await modal.locator('.alluser').check();await modal.locator('.all').check();await modal.locator('.app-custom-modal-confirm-btn').click();
    console.log('NATIVE_WAIT '+JSON.stringify({locale,phase,target,request:path.join(output,'native-request.json'),abortFile}));
    let response=null;const deadline=Date.now()+300000;
    while(!response){
      if(fs.existsSync(abortFile))throw Error('S01 native fixture aborted by its owner: '+fs.readFileSync(abortFile,'utf8').slice(0,300));
      if(guestError)throw Error(guestError);
      if(app.process().exitCode!==null)throw Error('S01 native fixture exited before a real save-dialog result');
      if(Date.now()>=deadline)throw Error('S01 real native dialog did not return within 300 seconds');
      response=await app.evaluate(()=>globalThis.__s01NativeResponse);if(!response)await wait(50);
    }
    nativeDialogs.push(response);if(response.error)throw Error('S01 real native-dialog wrapper failed: '+response.error);assert.equal(response.title,label(locale,'导出'));assert.equal(path.resolve(response.profile),profile);
    if(phase==='cancel'){assert.equal(response.canceled,true);assert.equal(fs.existsSync(target),false);await until(async()=>await modal.locator('.app-custom-modal-confirm-btn').isEnabled());await modal.locator('.app-custom-modal-cancel-btn').click();}
    else{assert.equal(response.canceled,false);assert.equal(path.resolve(response.filePath),target);await until(()=>fs.existsSync(target));await until(async()=>await modal.count()===0);const expected='\ufeff昵称,手机号,所在群组\r\n'+keys.map((key,index)=>key+',"'+String((index<10?190001:390001)+index)+'",'+(index<10?'':key)).join('\r\n');assert.equal(fs.readFileSync(target,'utf8'),expected);}
    await app.evaluate(({dialog})=>{dialog.showSaveDialog=globalThis.__s01OriginalSaveDialog;});
  }}finally{guest.removeListener('dialog',unexpectedDialog);}
  pass(locale+'-genuine-system-save-dialog-localized-title-real-cancel-and-atomic-CSV-save-with-public-key-values-preserved');
}
async function saveLocale(locale,current){await page.getByTestId('nav-settings').click();await page.getByTestId('setting-locale').selectOption(locale);await until(async()=>(await state()).settings.locale===locale);assert.equal(await page.locator('html').getAttribute('lang'),current);await page.getByTestId('nav-workspace').click();}
async function checkGuestLocale(guest,locale){assert.equal(await guest.locator('.lw-contact-info-open-btn').getAttribute('title'),label(locale,'查看联系人跟进记录'));const modal=await openExport(guest,locale);await modal.locator('.app-custom-modal-cancel-btn').click();}
(async()=>{
  prepare();if(process.argv.includes('--prepare')){passed=true;return;}
  for(const [index,locale]of locales.entries()){
    await launch(locale);if(index)assert.ok((await state()).accounts.every(account=>account.isOff));const {id,guest}=await addGuest('S01-public-'+locale);if(!nativeOnly){await contacts(guest,locale);await exportUI(guest,locale);}await nativeExport(guest,locale);
    if(index<locales.length-1){const next=locales[index+1];await saveLocale(next,locale);if(nativeOnly)pass(locale+'-native-title-profile-saved-'+next+'-before-normal-restart');else{await checkGuestLocale(guest,locale);const newer=await addGuest('S01-new-after-saving-'+next);await checkGuestLocale(newer.guest,locale);pass(locale+'-saved-'+next+'-old-and-new-production-guests-stay-startup-language-until-normal-restart');}}
    assert.equal((await state()).accounts.find(account=>account.id===id).platform,'whatsapp');await shutdown();
  }
  assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);assert.deepEqual(hashes(),sourceBefore);passed=true;
})().catch(e=>{error=e.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app){try{await app.evaluate(({dialog})=>{if(globalThis.__s01OriginalSaveDialog)dialog.showSaveDialog=globalThis.__s01OriginalSaveDialog;});}catch{}await app.close().catch(()=>{});}
  const sourceAfter=hashes();if(JSON.stringify(sourceBefore)!==JSON.stringify(sourceAfter)){passed=false;process.exitCode=1;error+='\nTracked production or fixture files changed during test';}
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,blocked,requests,pids,profile,locales,vietnamese:'user-skipped',sourceBefore,sourceAfter,geometry,backgroundPreferences,nativeMode,nativeOnly,nativeDialogs,nativeMissing,preparedOnly:process.argv.includes('--prepare'),originalExecuted:false,realDataTouched:false,externalApiCalled:false,realMessageSent:false,nativeDialogMocked:false,noteCancelSemantics:'No explicit cancel exists; focused draft reload discard is tested separately from follow modal cancellation.'},null,2));console.log(JSON.stringify({passed,checks,nativeMode,nativeOnly,nativeMissing,output}));
});
