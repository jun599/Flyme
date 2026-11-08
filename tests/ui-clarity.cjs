'use strict';
// One isolated Electron instance, built-in demo pages, and public fixture text only.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process'),{createHash}=require('node:crypto');
const {Store}=require('../src/core.cjs');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/ui-clarity');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile');
const checks=[],errors=[],screenshots=[],scenarios=[],fonts=[],contrast=[];
const protectedMainPID=Number(process.env.FREE_UI_CLARITY_PROTECTED_PID||8624);
assert.ok(Number.isSafeInteger(protectedMainPID)&&protectedMainPID>0,'protected PID must be positive');
const metadata={protectedMainPID,profile,scenarios,fonts,contrast,screenshots,realDataTouched:false,originalExecuted:false,externalServicesUsed:false};
let app,page,cdp,passed=false,error='',phase='setup';
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn){let last;for(let i=0;i<240;i++){try{const result=await fn();if(result)return result;}catch(e){last=e;}await wait(50);}throw last||Error('等待超时：'+phase);}
const state=()=>page.evaluate(()=>free.invoke('getState'));
const tab=id=>page.locator(`[data-select-account="${id}"]`);
function pass(name){checks.push(name);console.log('PASS '+name);}
function processSnapshot(){
  const command=`Get-Process | Where-Object { $_.ProcessName -eq 'electron' -or $_.Id -eq ${protectedMainPID} } | Select-Object @{Name='ProcessId';Expression={$_.Id}},@{Name='CreationDate';Expression={$_.StartTime.ToUniversalTime().ToString('o')}} | ConvertTo-Json -Compress`;
  const raw=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',windowsHide:true}).trim();
  const rows=raw?JSON.parse(raw):[];return(Array.isArray(rows)?rows:[rows]).sort((a,b)=>a.ProcessId-b.ProcessId);
}
async function shot(name){await page.mouse.move(400,15);await page.screenshot({path:path.join(output,name)});screenshots.push(name);}
async function stableView(){
  return until(async()=>{
    const dom=await page.locator('#guest-area').boundingBox();
    const native=await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].contentView.children.filter(child=>child.webContents).map(child=>child.getBounds()));
    if(!dom||native.length!==1)return false;
    return ['x','y','width','height'].every(key=>Math.abs(dom[key]-native[0][key])<=1)?{dom,native:native[0]}:false;
  });
}
async function resize(width){await app.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows()[0].setContentSize(width,920),width);await until(()=>page.evaluate(width=>innerWidth===width,width));await stableView();}
async function setLayout(mode){
  await page.getByTestId('nav-settings').click();await page.locator('#setting-layout').selectOption(mode);await page.getByTestId('save-settings').click();
  await until(async()=>(await state()).settings.layout===mode);await page.getByTestId('nav-workspace').click();await stableView();
}
async function setSidebar(expanded){
  if(await page.getByTestId('sidebar-toggle').getAttribute('aria-expanded')!==String(expanded))await page.getByTestId('sidebar-toggle').click();
  await until(()=>page.locator('.sidebar').evaluate((el,width)=>el.getBoundingClientRect().width===width,expanded?220:56));await stableView();
}
async function setAI(docked){await page.getByTestId(docked?'nav-ai':'nav-workspace').click();await until(()=>page.locator('#page-workspace').evaluate((el,value)=>el.classList.contains('ai-docked')===value,docked));await stableView();}
async function textMetrics(selector){
  return page.locator(selector).first().evaluate(el=>{
    const rgba=value=>{const n=value.match(/[\d.]+/g)?.map(Number)||[];return[n[0]||0,n[1]||0,n[2]||0,n[3]??1];};
    const over=(front,back)=>{const alpha=front[3]+back[3]*(1-front[3]);return[0,1,2].map(i=>alpha?(front[i]*front[3]+back[i]*back[3]*(1-front[3]))/alpha:0).concat(alpha);};
    const chain=[];for(let parent=el;parent;parent=parent.parentElement)chain.unshift(parent);
    let background=[255,255,255,1],opacity=1;
    for(const ancestor of chain){const style=getComputedStyle(ancestor);background=over(rgba(style.backgroundColor),background);opacity*=Number(style.opacity);}
    const style=getComputedStyle(el),foreground=rgba(style.color);foreground[3]*=opacity;
    const effective=over(foreground,background),luminance=rgb=>rgb.slice(0,3).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((sum,n,i)=>sum+n*[.2126,.7152,.0722][i],0);
    const a=luminance(effective),b=luminance(background);
    return{text:el.textContent.trim(),fontFamily:style.fontFamily,fontSize:parseFloat(style.fontSize),fontWeight:style.fontWeight,lineHeight:style.lineHeight,color:style.color,background:background.slice(0,3),effectiveColor:effective.slice(0,3),opacity,contrast:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)};
  });
}
async function fontEvidence(label,selectors,cjkOnly=[]){
  await page.evaluate(()=>document.fonts.ready);
  const {root:document}=await cdp.send('DOM.getDocument');
  for(const selector of selectors){
    const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:document.nodeId,selector});assert.ok(nodeId,'font node '+selector);
    const {fonts:actual}=await cdp.send('CSS.getPlatformFontsForNode',{nodeId});
    const record={label,selector,...await textMetrics(selector),fonts:actual};fonts.push(record);
    assert.ok(actual.some(font=>font.glyphCount>0),'rendered glyphs '+selector);
    assert.ok(!actual.some(font=>/simsun|nsimsun|宋体/i.test(font.familyName)&&font.glyphCount>0),'unexpected SimSun '+JSON.stringify(record));
    if(cjkOnly.includes(selector))assert.ok(actual.some(font=>/^Microsoft YaHei(?: UI)?$/i.test(font.familyName)&&font.glyphCount>0),'CJK must use Microsoft YaHei '+JSON.stringify(record));
  }
}
async function checkTabs(ids,label){
  const measure=()=>page.evaluate(ids=>{
    const rect=selector=>{const r=document.querySelector(selector).getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};};
    return{name:rect(`[data-select-account="${ids[0]}"] .account-tab-name`),close:rect(`[data-select-account="${ids[0]}"] [data-close-account]`),next:rect(`[data-select-account="${ids[1]}"]`)};
  },ids);
  await page.evaluate(()=>{accountUnread.clear();renderAccounts();});const baseline=await measure();
  for(const count of [1,100]){
    await page.evaluate(({id,count})=>{updateNewMessageCount(id,count);renderAccounts();},{id:ids[0],count});
    assert.deepEqual(await measure(),baseline,label+' unread count must not move text, close, or next tab');
    assert.equal(await tab(ids[0]).locator('.unread-badge').innerText(),count===1?'1':'99+');
  }
  for(const id of ids)for(const selector of ['.account-tab-name','[data-close-account]']){
    const control=tab(id).locator(selector);await control.click({trial:true});
    assert.equal(await control.evaluate(el=>{const r=el.getBoundingClientRect(),top=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return r.width>0&&r.height>0&&(el===top||el.contains(top));}),true,label+' tab hit '+selector);
  }
  await page.evaluate(()=>{accountUnread.clear();renderAccounts();});return baseline;
}
async function checkQuickbar(label){
  const geometry=await page.locator('#translation-quickbar').evaluate(bar=>{
    const rect=el=>{const r=el.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};};
    const bounds=rect(bar),panel=rect(bar.parentElement),grid=bar.querySelector('.quickbar-grid');
    const cells=[...bar.querySelectorAll('.quick-cell')].map(cell=>{
      const text=[];const walker=document.createTreeWalker(cell,NodeFilter.SHOW_TEXT);
      for(let node;node=walker.nextNode();)if(node.textContent.trim()&&!node.parentElement.closest('select,option,input')){const range=document.createRange();range.selectNodeContents(node);for(const r of range.getClientRects())if(r.width&&r.height)text.push({x:r.x,right:r.right});}
      return{bounds:rect(cell),scroll:cell.scrollWidth,client:cell.clientWidth,fontSize:parseFloat(getComputedStyle(cell).fontSize),text};
    });
    const controls=[...bar.querySelectorAll('input,select,button')].filter(el=>el.getClientRects().length).map(el=>{const r=el.getBoundingClientRect(),top=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{id:el.id,bounds:rect(el),disabled:el.disabled,type:el.type,fontSize:parseFloat(getComputedStyle(el).fontSize),hit:r.width>0&&r.height>0&&!!top&&(el===top||el.contains(top))};});
    return{bounds,panel,scroll:bar.scrollWidth,client:bar.clientWidth,grid:{scroll:grid.scrollWidth,client:grid.clientWidth},cells,controls,viewport:{width:innerWidth,height:innerHeight,scroll:document.documentElement.scrollWidth}};
  });
  metadata.lastQuickbar={label,geometry};
  assert.ok(geometry.bounds.x>=geometry.panel.x-1&&geometry.bounds.right<=geometry.panel.right+1,label+' bar stays in browser panel');
  assert.ok(geometry.bounds.right<=geometry.viewport.width+1&&geometry.viewport.scroll<=geometry.viewport.width+1,label+' no viewport horizontal overflow');
  assert.ok(geometry.scroll<=geometry.client+1&&geometry.grid.scroll<=geometry.grid.client+1,label+' no quickbar horizontal overflow');
  for(const cell of geometry.cells){
    assert.ok(cell.fontSize>=13,label+' quick label >=13px');
    assert.ok(cell.scroll<=cell.client+1,label+' quick label has no clipped overflow');
    assert.ok(cell.bounds.x>=geometry.bounds.x-1&&cell.bounds.right<=geometry.bounds.right+1,label+' cell inside quickbar');
    for(const text of cell.text)assert.ok(text.x>=cell.bounds.x-1&&text.right<=cell.bounds.right+1,label+' label text stays inside cell');
  }
  for(const control of geometry.controls){
    assert.ok(control.bounds.x>=geometry.bounds.x-1&&control.bounds.right<=geometry.bounds.right+1,label+' control inside quickbar '+control.id);
    assert.equal(control.hit,true,label+' reachable center '+control.id);
    if(control.type!=='checkbox'&&control.type!=='color')assert.ok(control.fontSize>=13,label+' quick control >=13px '+control.id);
    if(!control.disabled)await page.locator('#'+control.id).click({trial:true});
  }
  for(const selector of ['.quickbar-scope>strong','.quick-cell:nth-child(2)','#quick-language','#conversation-label']){
    const metric={label,selector,...await textMetrics(selector)};contrast.push(metric);assert.ok(metric.contrast>=4.5,label+' text contrast >=4.5 '+JSON.stringify(metric));
  }
  return geometry;
}
(async()=>{
  metadata.processesBefore=processSnapshot();
  metadata.sourceHashes=Object.fromEntries(fs.readdirSync(path.join(root,'src'),{recursive:true}).filter(file=>/\.(?:cjs|js|html|css)$/i.test(file)).sort().map(file=>[file.replace(/\\/g,'/'),createHash('sha256').update(fs.readFileSync(path.join(root,'src',file))).digest('hex')]));
  const store=new Store(path.join(profile,'state.json'));
  for(const name of ['演示甲','演示乙'])store.saveAccount({platform:'demo',name,translation:{incoming:false,outgoing:false}});
  store.saveSettings({theme:'light',locale:'zh-CN',layout:'horizontal',helperStyle:'panel',messageSound:false,messageNotice:'off',translation:{provider:'none'},historyTranslation:false});
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env,timeout:25000});
  metadata.testLaunchPID=app.process().pid;
  page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));await page.getByTestId('platform-demo').waitFor();
  metadata.runtime=await app.evaluate(()=>({versions:process.versions,pid:process.pid}));
  metadata.testMainPID=metadata.runtime.pid;assert.notEqual(metadata.testMainPID,protectedMainPID);
  assert.equal(path.resolve((await state()).runtime.dataDir),profile);
  assert.ok((await state()).accounts.every(account=>account.platform==='demo'&&!account.translation.incoming&&!account.translation.outgoing));
  await page.getByTestId('nav-workspace').click();
  if(!await page.locator('#translation-quickbar').isVisible())await page.locator('#toggle-translation-quickbar').click();
  await until(()=>page.locator('#conversation-label').isEnabled());await stableView();await resize(1420);
  const ids=(await state()).accounts.map(account=>account.id);
  cdp=await page.context().newCDPSession(page);await cdp.send('DOM.enable');await cdp.send('CSS.enable');
  const cjk=['.account-tab-name','.quickbar-scope>strong','.quick-cell:nth-child(2)'];
  await fontEvidence('baseline',[...cjk,'.quickbar-scope','#conversation-label','#quick-language','#outgoing-to'],cjk);
  await page.locator('#conversation-label').click();await page.locator('#conversation-kind-form').waitFor();await page.locator('#modal-close').click();await stableView();
  pass('platform-fonts-show-actual-microsoft-yahei-cjk-glyphs-without-simsun');
  // Production suspension creates the neutral gray state; it does not delete browser data.
  await tab(ids[1]).locator('.account-tab-name').click({button:'right'});await page.locator('#menu-suspend').click();
  await until(()=>tab(ids[1]).evaluate(el=>el.classList.contains('account-not-running')));
  const gray={label:'suspended-neutral-tab',selector:`[data-select-account="${ids[1]}"] .account-tab-name`,...await textMetrics(`[data-select-account="${ids[1]}"] .account-tab-name`)};contrast.push(gray);
  assert.ok(gray.contrast>=4.5,'gray tab contrast >=4.5 '+JSON.stringify(gray));assert.equal(gray.opacity,1,'neutral tab text retains full opacity');await shot('gray-tab-1420.png');
  await tab(ids[1]).locator('[data-resume-account]').click();await until(()=>page.locator('#conversation-label').isEnabled());await stableView();
  await tab(ids[0]).locator('.account-tab-name').click();await until(async()=>(await state()).selectedId===ids[0]);await stableView();
  pass('gray-tab-readable-with-full-opacity-and-production-resume-retained');
  for(const width of [1420,1080])for(const mode of ['horizontal','vertical']){
    phase=`${width}-${mode}`;await setAI(false);await setLayout(mode);await resize(width);
    for(const expanded of [false,true])for(const docked of [false,true]){
      const label=`${width}-${mode}-sidebar-${expanded?'expanded':'compact'}-ai-${docked?'docked':'closed'}`;phase=label;
      await setSidebar(expanded);await setAI(docked);
      const tabs=await checkTabs(ids,label),quickbar=await checkQuickbar(label),view=await stableView();
      scenarios.push({label,width,mode,expanded,docked,tabs,quickbar,view});
      await shot(label+'.png');
      if(expanded&&!docked)await fontEvidence(label,['.sidebar-expanded .nav-label','.sidebar-expanded .local-status'],['.sidebar-expanded .nav-label','.sidebar-expanded .local-status']);
      pass(label+'-13px-contrast-hit-areas-stable-unread-and-native-bounds');
    }
  }
  assert.deepEqual(errors,[]);passed=true;
})().catch(async e=>{
  error=e.stack;console.error(error);process.exitCode=1;
  if(page&&!page.isClosed())await shot('failure.png').catch(()=>{});
}).finally(async()=>{
  if(cdp)await cdp.detach().catch(()=>{});if(app)await app.close().catch(e=>{passed=false;error+='\nclose: '+e.stack;process.exitCode=1;});
  try{
    metadata.processesAfter=processSnapshot();
    const before=metadata.processesBefore?.find(process=>process.ProcessId===protectedMainPID),after=metadata.processesAfter.find(process=>process.ProcessId===protectedMainPID);
    metadata.protectedMainPreserved=before?!!after&&before.CreationDate===after.CreationDate:null;
    if(before)assert.equal(metadata.protectedMainPreserved,true,'existing protected main process stays alive with the same start time');
  }catch(e){passed=false;error+='\nprocess verification: '+e.stack;process.exitCode=1;}
  fs.writeFileSync(path.join(output,'metadata.json'),JSON.stringify(metadata,null,2));
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,phase,checks,error,errors,output,profile,protectedMainPID,testMainPID:metadata.testMainPID,protectedMainPreserved:metadata.protectedMainPreserved,realDataTouched:false,originalExecuted:false,externalServicesUsed:false},null,2));
  console.log(JSON.stringify({passed,checks,output,protectedMainPID,protectedMainPreserved:metadata.protectedMainPreserved}));
});
