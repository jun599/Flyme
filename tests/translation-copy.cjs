'use strict';
// Production host/preload, public local WA fixture, real Chromium selection and
// OS clipboard. Only read after a new clipboard sequence owned by this test.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),baseline=process.argv.includes('--baseline'),platform=process.argv.includes('--pure')?'whatsapp-pure':'whatsapp',base=path.join(root,'output/translation-copy-20261102');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,baseline?'baseline-':'fixed-')),profile=path.join(output,'profile'),{Store}=require('../src/core.cjs');
const publicBody='Public translation copy fixture',publicResult='你在做什么呢？\n公开译文复制检查。';
const files=['src/main.cjs','src/chat-preload.cjs','src/chat-bridge.cjs','tests/translation-copy.cjs'];
const hashes=()=>Object.fromEntries(files.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const report={passed:false,baseline,platform,output,profile,checks:[],sourcesBefore:hashes(),errors:[],realDataTouched:false,realAccountsUsed:false,externalNetworkUsed:false,messagesSent:false,clipboardOriginalRead:false};
let app,desktop,guest,guestId;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(read,label,timeout=10000){for(const end=Date.now()+timeout;Date.now()<end;){const value=await read();if(value)return value;await pause(40);}throw Error(label+' timed out');}
function pass(label){report.checks.push(label);console.log('PASS '+label);}
const metadataScript=String.raw`Add-Type -TypeDefinition @'
using System;using System.Runtime.InteropServices;
public static class PublicTextClipboardMetadata {
 [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
 [DllImport("user32.dll")] public static extern IntPtr GetClipboardOwner();
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
}
'@
$first=[PublicTextClipboardMetadata]::GetClipboardSequenceNumber()
$owner=[PublicTextClipboardMetadata]::GetClipboardOwner()
[uint32]$ownerPid=0
if($owner -ne [IntPtr]::Zero){[void][PublicTextClipboardMetadata]::GetWindowThreadProcessId($owner,[ref]$ownerPid)}
$last=[PublicTextClipboardMetadata]::GetClipboardSequenceNumber()
@{sequence=$last;ownerPid=$ownerPid;consistent=($first -eq $last)}|ConvertTo-Json -Compress`;
function metadata(){return JSON.parse(execFileSync(path.join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-Command',metadataScript],{encoding:'utf8',windowsHide:true,timeout:15000}).replace(/^\uFEFF/,''));}
async function copied(action,expected,label){
  const before=metadata();await action();
  const after=await until(()=>{const value=metadata();return value.consistent&&value.sequence!==before.sequence?value:null;},label+' clipboard updated');
  const pids=await app.evaluate(({app})=>[process.pid,...app.getAppMetrics().map(value=>value.pid)]);assert.ok(pids.includes(after.ownerPid),'Stop before reading a clipboard owned by another process');
  assert.deepEqual(metadata(),after,'Clipboard changed before read');
  const actual=await app.evaluate(({clipboard})=>clipboard.readText());assert.deepEqual(metadata(),after,'Clipboard changed during read');assert.equal(actual.replace(/\r\n/g,'\n'),expected,label);report.lastClipboard={before,after,ownerPids:pids,text:actual};
}
async function select(selector,start=0,end){
  await app.evaluate(({webContents},id)=>webContents.fromId(id).focus(),guestId);
  await guest.locator(selector).evaluate((node,{start,end})=>{document.activeElement?.blur();const text=node.firstChild,range=document.createRange();range.setStart(text,start);range.setEnd(text,end??text.length);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);},{start,end});
}
async function nativeMenuCopy(selector){
  const before=await app.evaluate(()=>globalThis.__textCopyMenus.length);await guest.locator(selector).click({button:'right'});
  await until(async()=>await app.evaluate(()=>globalThis.__textCopyMenus.length)>before,'production context menu');
  const invoked=await app.evaluate(({webContents})=>{const menu=globalThis.__textCopyMenus.at(-1),focused=webContents.getFocusedWebContents(),item=menu.getMenuItemById('guest-copy-selection');if(!item?.enabled)throw Error('Copy menu disabled for selected translation');const result={focusedId:focused?.id,focusedURL:focused?.getURL()};item.click();return result;});assert.equal(invoked.focusedId,guestId,'Test input must focus its own guest WebContents');report.menuInvocation=invoked;
}
async function run(){
  fs.mkdirSync(profile,{recursive:true});const seed=new Store(path.join(profile,'state.json'));seed.saveSettings({messageSound:false,messageNotice:'off',clientCloseType:2,removeEndpoint:false});await seed.closeNavigation();
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};delete env.ELECTRON_RUN_AS_NODE;
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND'],timeout:30000});
  let html=fs.readFileSync(path.join(__dirname,'fixtures/wa-current.html'),'utf8').replace("identity();fixture.append('Current structure history',{timestamp:midnight-1});fixture.append('Own history',{own:true,timestamp:midnight-1});",'identity();');
  await app.evaluate(({app,session,Menu},{html,publicBody,publicResult})=>{
    globalThis.__textCopyMenus=[];globalThis.__textCopyFetches=[];globalThis.__textCopyBlocked=[];
    const build=Menu.buildFromTemplate;Menu.buildFromTemplate=function(template){const menu=build.call(this,template);if(template[0]?.id==='guest-copy-selection')menu.popup=()=>globalThis.__textCopyMenus.push(menu);return menu;};
    globalThis.fetch=async input=>{const url=new URL(String(input));if(url.origin!=='https://translate.googleapis.com'||url.searchParams.get('q')!==publicBody)throw Error('Only the public translation fixture may use the mock');globalThis.__textCopyFetches.push(url.searchParams.get('q'));return new Response(JSON.stringify([[[publicResult,publicBody,null,null]],null,'en']),{headers:{'content-type':'application/json'}});};
    const install=ses=>{ses.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(details,done)=>{const url=new URL(details.url),allowed=url.origin==='https://web.whatsapp.com'&&['/public-text-copy','/favicon.ico'].includes(url.pathname);if(!allowed)globalThis.__textCopyBlocked.push(url.origin);done({cancel:!allowed});});ses.protocol.handle('https',request=>new Response(new URL(request.url).pathname==='/public-text-copy'?html:'',{headers:{'content-type':'text/html;charset=utf-8'}}));};install(session.defaultSession);app.on('session-created',install);
  },{html,publicBody,publicResult});
  desktop=await app.firstWindow();desktop.on('pageerror',error=>report.errors.push(error.message));await desktop.getByTestId('platform-demo').waitFor();
  const before=new Set(app.context().pages());await desktop.evaluate(platform=>free.invoke('saveAccount',{platform,name:'Public copy isolated account',url:'https://web.whatsapp.com/public-text-copy',translation:{provider:'google',incoming:true,outgoing:false,group:false}}),platform);
  await desktop.getByTestId('nav-workspace').click();guest=await until(()=>app.context().pages().find(page=>!before.has(page)&&page!==desktop),'owned guest');guest.on('pageerror',error=>report.errors.push(error.message));await guest.waitForFunction(()=>!!window.fixture);
  guestId=await app.evaluate(({webContents})=>webContents.getAllWebContents().find(value=>value.getURL()==='https://web.whatsapp.com/public-text-copy').id);
  await guest.evaluate(text=>fixture.append(text),publicBody);await guest.locator('.hg-translate-res').waitFor();assert.equal(await guest.locator('.hg-translate-res').innerText(),publicResult);
  await guest.locator('.hg-translate-res').click();await select('.hg-translate-res');await copied(()=>nativeMenuCopy('.hg-translate-res'),publicResult,'native host menu copy');pass('Production host right-click menu copy preserves a selected Chinese multiline translation');
  // Model the native page's document capture listeners over message rows. The
  // injected translation is not part of that page's original message model.
  await guest.evaluate(publicBody=>{
    window.copyFixture={selections:0,copies:0,contexts:0,keys:0};
    document.addEventListener('mousedown',event=>{if(event.target.closest('[data-id]')){copyFixture.selections++;event.preventDefault();}},true);
    document.addEventListener('copy',event=>{copyFixture.copies++;event.clipboardData.setData('text/plain',publicBody);event.preventDefault();},true);
    document.addEventListener('contextmenu',event=>{if(event.target.closest('[data-id]')){copyFixture.contexts++;event.preventDefault();}},true);
    document.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='c'){copyFixture.keys++;event.preventDefault();}},true);
  },publicBody);
  await app.evaluate(({BrowserWindow,webContents},id)=>{const win=BrowserWindow.getAllWindows()[0];win.show();win.focus();webContents.fromId(id).focus();},guestId);
  // Drag across the actual first rendered line, rather than the union bounding
  // box of a multiline inline span. The latter can place the diagonal endpoint
  // in unpainted space, selecting only the first glyph under native composition.
  const bounds=await guest.locator('.hg-translate-res').evaluate(node=>{const selection=getSelection();selection.removeAllRanges();const range=document.createRange(),text=node.firstChild;range.setStart(text,0);range.setEnd(text,text.textContent.indexOf('\n'));const rect=range.getBoundingClientRect();return{x:rect.x,y:rect.y,width:rect.width,height:rect.height,focused:document.hasFocus()};});
  assert.ok(bounds.width>30&&bounds.height>0&&bounds.focused,'The public translation line must be laid out and focused before real mouse drag');report.dragBounds=bounds;
  await guest.mouse.move(bounds.x+1,bounds.y+bounds.height/2);await guest.mouse.down();await guest.mouse.move(bounds.x+bounds.width-1,bounds.y+bounds.height/2,{steps:12});await guest.mouse.up();
  report.dragSelection=await guest.evaluate(()=>({selected:getSelection().toString(),events:copyFixture}));
  if(baseline){report.bugReproduced=report.dragSelection.selected===''&&report.dragSelection.events.selections>0;assert.equal(report.bugReproduced,true);pass('Baseline platform message capture prevents selection despite user-select:text');return;}
  assert.ok(report.dragSelection.selected.includes('你在做什么呢？'));assert.equal(report.dragSelection.events.selections,0);pass('Real mouse drag selects the injected translation despite native ancestor mousedown handling');
  await select('.hg-translate-res');await copied(()=>nativeMenuCopy('.hg-translate-res'),publicResult,'protected native menu copy');pass('Right-clicking the selected translation reaches the production native menu and copies the translation rather than original body');
  await select('.hg-translate-res',1,6);const partial=publicResult.slice(1,6);await copied(()=>guest.keyboard.press('Control+C'),partial,'partial keyboard copy');pass('Ctrl+C preserves partial Chinese selection without platform shortcut/copy override');
  await guest.evaluate(()=>{const input=document.createElement('textarea');input.id='public-copy-input';input.value='Public input must use its own copy';document.body.append(input);});await guest.locator('#public-copy-input').focus();await guest.locator('#public-copy-input').evaluate(node=>node.select());
  const counts=await guest.evaluate(()=>({...copyFixture}));await guest.keyboard.press('Control+C');assert.equal(await guest.evaluate(()=>copyFixture.keys),counts.keys+1);pass('A focused input with its own selection keeps native platform keyboard handling');
  assert.deepEqual(await guest.evaluate(()=>fixture.sent),[]);assert.equal((await app.evaluate(()=>globalThis.__textCopyFetches)).length,1);assert.deepEqual(report.errors,[]);await guest.screenshot({path:path.join(output,'translation-selection.png')});report.passed=true;
}
run().catch(error=>{report.error=error.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app){try{report.blockedNetwork=await app.evaluate(()=>globalThis.__textCopyBlocked);await app.close();report.closedNormally=true;}catch(error){report.cleanupError=error.stack;report.passed=false;process.exitCode=1;}}
  report.sourcesAfter=hashes();report.sourcesUnchanged=JSON.stringify(report.sourcesBefore)===JSON.stringify(report.sourcesAfter);if(!report.sourcesUnchanged){report.passed=false;process.exitCode=1;}fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:report.passed,baseline,bugReproduced:report.bugReproduced,checks:report.checks.length,output,error:report.error}));
});
