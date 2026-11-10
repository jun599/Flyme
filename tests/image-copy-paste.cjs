'use strict';
// Default is preparation only. The explicit run flag authorizes one public
// image copy followed by one real Ctrl+V into a fixture. --host-menu uses the
// production image context menu; --inspect-host-menu opens it without copying.
// Neither path exercises the real WhatsApp message-menu Copy handler.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const crypto=require('node:crypto'),zlib=require('node:zlib'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),args=process.argv.slice(2),run=args.includes('--run-one-public-image'),inspectHostMenu=args.includes('--inspect-host-menu'),hostMenu=inspectHostMenu||args.includes('--host-menu');
assert.ok(args.every(value=>['--run-one-public-image','--host-menu','--inspect-host-menu'].includes(value))&&new Set(args).size===args.length,'Supported flags: --run-one-public-image, --host-menu, --inspect-host-menu');
assert.ok(!inspectHostMenu||!run,'Inspection must not be combined with the clipboard-write run flag');
const startUI=run||inspectHostMenu;
const base=path.join(root,'output/image-copy-20261102');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,inspectHostMenu?'host-inspect-':run?(hostMenu?'host-run-':'run-'):'prepared-')),profile=path.join(output,'profile'),runtime=path.join(output,'runtime');
const width=64,height=48,rgba=Buffer.alloc(width*height*4),colors=[[18,102,117],[240,153,34],[171,43,76],[24,35,64]];
for(let y=0;y<height;y++)for(let x=0;x<width;x++){const color=colors[(Math.floor(x/8)+Math.floor(y/8)*3)%colors.length],at=(y*width+x)*4;rgba.set([...color,255],at);}
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const crcTable=Uint32Array.from({length:256},(_,value)=>{for(let bit=0;bit<8;bit++)value=value&1?0xedb88320^(value>>>1):value>>>1;return value>>>0;});
function chunk(kind,bytes){const name=Buffer.from(kind),out=Buffer.alloc(bytes.length+12);out.writeUInt32BE(bytes.length);name.copy(out,4);bytes.copy(out,8);let crc=0xffffffff;for(const byte of Buffer.concat([name,bytes]))crc=crcTable[(crc^byte)&255]^(crc>>>8);out.writeUInt32BE((crc^0xffffffff)>>>0,bytes.length+8);return out;}
const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
const rows=Buffer.alloc(height*(width*4+1));for(let y=0;y<height;y++)rgba.copy(rows,y*(width*4+1)+1,y*width*4,(y+1)*width*4);
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
const imageFile=path.join(output,'public-checkerboard-64x48.png');fs.writeFileSync(imageFile,png);
const nonce=crypto.randomUUID(),origin='https://web.whatsapp.com',pageURL=origin+'/public-copy-paste-fixture',imageURL=origin+'/public-checkerboard.png';
const tracked=['src/main.cjs','src/permissions.cjs','src/chat-preload.cjs','src/caption-preload.cjs','src/core.cjs','tests/image-copy-paste.cjs'];
const sources=()=>Object.fromEntries(tracked.map(file=>[file,sha(fs.readFileSync(path.join(root,file)))])),sourceBefore=sources();
const plan={version:require('../package.json').version,mode:inspectHostMenu?'inspect-host-menu':run?(hostMenu?'one-public-host-menu-image':'one-public-image'):'prepare-only',hostMenu,output,imageFile,width,height,rgbaSha256:sha(rgba),pngSha256:sha(png),colors,nonce,exactLocalOrigin:origin,pageURL,imageURL,uiStarted:false,clipboardWritten:false,clipboardContentRead:false,realDataTouched:false,realAccountUsed:false,externalMessages:false,realWhatsAppMenuCovered:false,runCommand:'node tests/image-copy-paste.cjs '+(hostMenu?'--host-menu ':'')+'--run-one-public-image',inspectCommand:'node tests/image-copy-paste.cjs --inspect-host-menu',sourceBefore};
fs.writeFileSync(path.join(output,'prepare.json'),JSON.stringify(plan,null,2)+'\n');
if(!startUI){console.log(JSON.stringify(plan,null,2));process.exit(0);}
assert.equal(process.platform,'win32','The ownership gate uses Windows clipboard metadata');

// These three Win32 APIs expose metadata only. No OpenClipboard/GetClipboardData,
// Electron clipboard.read*, clipboard.writeImage or original-content backup.
const metadataCommand=String.raw`$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class FlymePublicClipboardMetadata {
 [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
 [DllImport("user32.dll")] public static extern IntPtr GetClipboardOwner();
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint ownerPid);
}
'@
$first=[FlymePublicClipboardMetadata]::GetClipboardSequenceNumber()
$window=[FlymePublicClipboardMetadata]::GetClipboardOwner()
[uint32]$ownerPid=0
if($window -ne [IntPtr]::Zero){[void][FlymePublicClipboardMetadata]::GetWindowThreadProcessId($window,[ref]$ownerPid)}
$last=[FlymePublicClipboardMetadata]::GetClipboardSequenceNumber()
[ordered]@{sequence=$last;ownerWindow=$window.ToInt64().ToString();ownerPid=$ownerPid;consistent=($first -eq $last)}|ConvertTo-Json -Compress`;
function metadata(){const executable=path.join(process.env.SystemRoot||'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),value=JSON.parse(execFileSync(executable,['-NoLogo','-NoProfile','-NonInteractive','-Command',metadataCommand],{encoding:'utf8',windowsHide:true,timeout:15000}).replace(/^\uFEFF/,''));assert.ok(Number.isSafeInteger(value.sequence)&&value.sequence>0&&Number.isSafeInteger(value.ownerPid)&&value.ownerPid>=0&&value.consistent===true,'Clipboard metadata unavailable/unstable; stop without paste');return value;}
const sameMetadata=(left,right)=>left.sequence===right.sequence&&left.ownerPid===right.ownerPid&&left.ownerWindow===right.ownerWindow;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(operation,label,timeout=15000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{const value=await operation();if(value)return value;}catch(error){last=error;}await delay(75);}throw new Error('Public image test timeout: '+label,{cause:last});}
const html=`<!doctype html><meta charset="utf-8"><title>Public 64x48 copy/paste fixture</title>
<style>body{margin:0;font:16px sans-serif;color:#14333b;background:#f6f8f9}#pane-side{padding:12px;background:#e5edef}#main{padding:20px}header{margin-bottom:16px}img{width:${hostMenu?640:320}px;height:${hostMenu?480:240}px;object-fit:contain;image-rendering:pixelated;background:#d4dce0;border:2px solid #2c7e88}button{display:${hostMenu?'none':'block'};padding:12px;margin:14px 0}#native-composer{min-height:280px;border:2px solid #2c7e88;padding:12px;background:white}#status{white-space:pre-wrap}</style>
<aside id="pane-side">Isolated public fixture. No real account or sending.</aside><main id="main"><header>Public multi-color 64 × 48 PNG</header><img id="source-image" src="/public-checkerboard.png" alt="Known public checkerboard"><button id="copy-public" disabled>Copy this public PNG once</button><footer><div id="native-composer" role="textbox" contenteditable="true" aria-label="Public native contenteditable paste area">Paste area</div></footer><p id="status">Preparation only</p></main>
<script>
window.publicImageTest={ready:false,copyEnabled:false,copyCalls:[],pasteEnabled:false,pasteCalls:0,paste:null,pendingFile:null};
(async()=>{const state=window.publicImageTest;state.blob=await(await fetch('/public-checkerboard.png')).blob();await document.querySelector('#source-image').decode();state.ready=true;})();
document.querySelector('#copy-public').addEventListener('click',async event=>{
 const state=window.publicImageTest;if(!state.copyEnabled||state.copyCalls.length)return;state.copyEnabled=false;event.currentTarget.disabled=true;
 const call={trusted:event.isTrusted,focused:document.hasFocus(),startedAt:Date.now()};state.copyCalls.push(call);
 if(!call.trusted||!call.focused){call.resolved=false;call.error={name:'FixtureInputRejected',message:'A trusted focused click is required'};call.finishedAt=Date.now();return;}
 try{await navigator.clipboard.write([new ClipboardItem({'image/png':Promise.resolve(state.blob)})]);call.resolved=true;}catch(error){call.resolved=false;call.error={name:error.name,message:error.message};}finally{call.finishedAt=Date.now();}
});
document.querySelector('#native-composer').addEventListener('paste',event=>{
 event.preventDefault();const state=window.publicImageTest;if(!state.pasteEnabled||state.pasteCalls)return;state.pasteEnabled=false;state.pasteCalls++;
 state.paste={trusted:event.isTrusted,focused:document.hasFocus()};
 if(!state.paste.trusted||!state.paste.focused){state.paste.error='A trusted focused paste is required';return;}
 // The driver has just checked the newly-owned sequence before Ctrl+V.
 // Hold a file handle; pixel decoding waits for the post-event metadata gate.
 const files=Array.from(event.clipboardData.items).filter(item=>item.kind==='file'&&item.type==='image/png');
 if(files.length!==1){state.paste.error='Expected exactly one public PNG';return;}state.pendingFile=files[0].getAsFile();
});
window.finishPublicImagePaste=async()=>{
 const state=window.publicImageTest;if(state.pasteCalls!==1||!state.pendingFile||!state.paste?.trusted)throw Error('No gated trusted PNG paste');
 const url=URL.createObjectURL(state.pendingFile),preview=new Image();preview.id='pasted-preview';preview.alt='Pasted public checkerboard';preview.contentEditable='false';preview.src=url;
 try{await preview.decode();document.querySelector('#native-composer').replaceChildren(preview);const canvas=document.createElement('canvas');canvas.width=preview.naturalWidth;canvas.height=preview.naturalHeight;const context=canvas.getContext('2d');context.drawImage(preview,0,0);state.paste.width=canvas.width;state.paste.height=canvas.height;state.paste.rgba=Array.from(context.getImageData(0,0,canvas.width,canvas.height).data);document.querySelector('#status').textContent='Known public PNG copied once and pasted once; preview decoded.';return state.paste;}finally{state.pendingFile=null;URL.revokeObjectURL(url);}
};
</script>`;

let app,host,guest,launcher,mainIdentity,ownedPids=[],clipboardBefore,clipboardAfter,pasteBefore,pasteAfter,pasteFinal,writeRecord,pasteRecord,error='',passed=false,phase='preparing',exitCode=null;
const ownershipObservations=[],report={...plan,uiStarted:false,clipboardContentRead:false,clipboardOriginalContentRead:false,clipboardOriginalContentSaved:false,clipboardWriteCalls:0,clipboardPasteCalls:0,ownershipObservations,exactOriginServedLocally:true,realWhatsAppMenuCovered:false};
async function ownedProcesses(){const value=await app.evaluate(({app,webContents},url)=>({pids:app.getAppMetrics().map(value=>value.pid),guestPid:webContents.getAllWebContents().find(value=>value.getURL()===url)?.getOSProcessId()}),pageURL);ownedPids=[...new Set([launcher.pid,mainIdentity.pid,value.guestPid,...value.pids].filter(value=>Number.isSafeInteger(value)&&value>0))];return ownedPids;}
function assertOwned(value){assert.ok(value.consistent&&ownedPids.includes(value.ownerPid)&&value.ownerWindow!=='0','Clipboard ownership is not proven to this test process; stop without paste/read');}
async function shutdown(){if(!app)return;const own=app;await ownedProcesses();report.ownedPids=ownedPids;await own.evaluate(({app})=>app.quit());await until(()=>launcher.exitCode!==null,'owned app normal exit');exitCode=launcher.exitCode;assert.equal(exitCode,0);await until(()=>ownedPids.every(pid=>{try{process.kill(pid,0);return false;}catch(error){if(error.code==='ESRCH')return true;throw error;}}),'all owned processes exit');report.allOwnedProcessesExited=true;app=null;}
async function main(){
 const {runtimeFiles}=require('../scripts/package.cjs');fs.mkdirSync(runtime,{recursive:true});
 for(const file of runtimeFiles)fs.copyFileSync(path.join(root,'runtime',file),path.join(runtime,file));
 fs.cpSync(path.join(root,'runtime/locales'),path.join(runtime,'locales'),{recursive:true});
 const entry=path.join(runtime,'resources/app');fs.mkdirSync(entry,{recursive:true});
 fs.writeFileSync(path.join(entry,'package.json'),JSON.stringify({name:'flyme-public-image-copy-paste-fixture',version:plan.version,main:'index.cjs'}));
 const {Store}=require('../src/core.cjs'),store=new Store(path.join(profile,'state.json'));
 store.saveSettings({autoLaunch:false,messageSound:false,messageNotice:'off',translation:{provider:'none'},doubleInput:false});
 store.saveAccount({platform:'whatsapp',name:'Public image copy/paste fixture',url:pageURL,translation:{incoming:false,outgoing:false,prohibitChinese:false}});
 const accountId=store.state.selectedId;
 const wrapper=`'use strict';
const {app,session,Menu}=require('electron');const seen=new WeakSet(),fixture=globalThis.__publicImageFixture={nonce:${JSON.stringify(nonce)},permissions:[],requests:[],blocked:[],contexts:[],menus:[],copyCalls:[],hostCopyEnabled:false,productionMain:${JSON.stringify(path.join(root,'src/main.cjs'))}};
const origin=${JSON.stringify(origin)},pageURL=${JSON.stringify(pageURL)},imageURL=${JSON.stringify(imageURL)},html=${JSON.stringify(html)},png=Buffer.from(${JSON.stringify(png.toString('base64'))},'base64');
if(${hostMenu}){
 const build=Menu.buildFromTemplate.bind(Menu),templates=globalThis.__publicImageMenus=[];
 Menu.buildFromTemplate=template=>{const menu=build(template),index=templates.push(template)-1,entry={index,items:template.map(item=>({id:item.id,label:item.label,role:item.role,type:item.type,enabled:item.enabled!==false})),popup:false};fixture.menus.push(entry);menu.popup=options=>{entry.popup=true;entry.windowId=options.window?.id;};return menu;};
 app.on('web-contents-created',(_event,contents)=>{
  contents.on('context-menu',(_event,params)=>fixture.contexts.push({id:contents.id,url:contents.getURL(),x:params.x,y:params.y,mediaType:params.mediaType,hasImageContents:params.hasImageContents,selectionText:params.selectionText,isEditable:params.isEditable}));
  const copy=contents.copyImageAt.bind(contents);contents.copyImageAt=(x,y)=>{if(!fixture.hostCopyEnabled||fixture.copyCalls.length)throw Error('Only one explicitly authorized public host-menu image copy is allowed');fixture.hostCopyEnabled=false;const call={id:contents.id,url:contents.getURL(),x,y,focused:contents.isFocused(),startedAt:Date.now()};fixture.copyCalls.push(call);try{copy(x,y);call.resolved=true;}catch(error){call.resolved=false;call.error={name:error.name,message:error.message};throw error;}finally{call.finishedAt=Date.now();}};
 });
}
function guard(ses){if(seen.has(ses))return;seen.add(ses);
 ses.protocol.handle('https',request=>{const allowed=request.url===pageURL||request.url===imageURL;fixture.requests.push({url:request.url,allowed});if(!allowed)return new Response('Not the public fixture',{status:404});return request.url===imageURL?new Response(png,{headers:{'Content-Type':'image/png'}}):new Response(html,{headers:{'Content-Type':'text/html;charset=utf-8','Content-Security-Policy':"default-src 'none'; img-src 'self' blob:; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'"}});});
 const check=ses.setPermissionCheckHandler.bind(ses),permission=ses.setPermissionRequestHandler.bind(ses);
 ses.setPermissionCheckHandler=handler=>check((contents,name,securityOrigin,details)=>{const result=handler(contents,name,securityOrigin,details);if(name.startsWith('clipboard'))fixture.permissions.push({kind:'check',name,result,origin:securityOrigin,isMainFrame:details?.isMainFrame});return result;});
 ses.setPermissionRequestHandler=handler=>permission((contents,name,callback,details)=>handler(contents,name,result=>{if(name.startsWith('clipboard'))fixture.permissions.push({kind:'request',name,result,isMainFrame:details?.isMainFrame});callback(result);},details));
 ses.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(request,done)=>{const allowed=request.url===pageURL||request.url===imageURL;if(!allowed)fixture.blocked.push(new URL(request.url).origin);done({cancel:!allowed});});
}
app.on('session-created',guard);app.whenReady().then(()=>guard(session.defaultSession));require(fixture.productionMain);
`;
 fs.writeFileSync(path.join(entry,'index.cjs'),wrapper);
 let playwright;try{playwright=require('playwright');}catch{playwright=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
 const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of Object.keys(env))if(/^(?:NODE_OPTIONS|NODE_PATH|ELECTRON_.*|FREE_REBUILD_(?:DEBUG_PORT|READONLY_INSPECTION|METADATA_INSPECTION|TEST_STATUS))$/.test(key))delete env[key];
 phase='boot';app=await playwright._electron.launch({executablePath:path.join(runtime,'electron.exe'),cwd:output,env,args:['--disable-background-networking','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND'],timeout:30000});launcher=app.process();report.uiStarted=true;
 mainIdentity=await app.evaluate(({app},nonce)=>({pid:process.pid,parentPid:process.ppid,execPath:process.execPath,appPath:app.getAppPath(),dataDir:process.env.FREE_REBUILD_DATA_DIR,userData:app.getPath('userData'),nonce:globalThis.__publicImageFixture?.nonce}),nonce);
 assert.equal(mainIdentity.execPath,path.join(runtime,'electron.exe'));assert.equal(mainIdentity.appPath,entry);assert.equal(mainIdentity.dataDir,profile);assert.equal(mainIdentity.userData,path.join(profile,'browser'));assert.equal(mainIdentity.nonce,nonce);assert.ok(mainIdentity.pid===launcher.pid||mainIdentity.parentPid===launcher.pid);report.identity=mainIdentity;
 host=await app.firstWindow();host.setDefaultTimeout(15000);await host.waitForLoadState('load');await host.getByTestId('platform-demo').waitFor();await host.getByTestId('nav-workspace').click();
 const state=await host.evaluate(()=>free.invoke('getState'));assert.equal(state.runtime.dataDir,profile);assert.equal(state.accounts.length,1);assert.equal(state.selectedId,accountId);assert.equal(state.accounts[0].url,pageURL);
 guest=await until(()=>app.context().pages().find(page=>page!==host&&page.url()===pageURL),'exact local official-origin guest');await guest.waitForFunction(()=>window.publicImageTest?.ready);
 await app.evaluate(({BrowserWindow,webContents},{url,title})=>{const window=BrowserWindow.getAllWindows()[0];window.setTitle(title);window.show();window.focus();webContents.getAllWebContents().find(value=>value.getURL()===url).focus();},{url:pageURL,title:'Flyme public image '+nonce.slice(0,8)});
 await guest.locator('#source-image').click();
 assert.equal(await app.evaluate(({BrowserWindow,webContents},url)=>{const window=BrowserWindow.getAllWindows()[0],guest=webContents.getAllWebContents().find(value=>value.getURL()===url);return window.isVisible()&&!window.isMinimized()&&window.isFocused()&&guest.isFocused();},pageURL),true,'Own native window and guest must be focused before writing');
 const decodedSource=await guest.locator('#source-image').evaluate(image=>{const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;const context=canvas.getContext('2d');context.drawImage(image,0,0);return{width:canvas.width,height:canvas.height,rgba:Array.from(context.getImageData(0,0,canvas.width,canvas.height).data)};});
 assert.equal(decodedSource.width,width);assert.equal(decodedSource.height,height);assert.deepEqual(Buffer.from(decodedSource.rgba),rgba);await ownedProcesses();
 if(hostMenu){
  phase='host-image-context-menu';const bounds=await guest.locator('#source-image').boundingBox();assert.ok(bounds.width>=400&&bounds.height>=400,'The source must be displayed as an enlarged image');
  await guest.evaluate(()=>window.getSelection().removeAllRanges());await guest.locator('#source-image').click({button:'right'});
  const observed=await until(()=>app.evaluate(()=>{const fixture=globalThis.__publicImageFixture,context=fixture.contexts.at(-1),menu=fixture.menus.findLast(menu=>menu.popup&&menu.items.some(item=>item.id==='guest-copy-image'));return context&&menu?{context,menu,copies:fixture.copyCalls}:null;}),'production host image context menu');
  assert.equal(observed.context.url,pageURL);assert.equal(observed.context.mediaType,'image');assert.equal(observed.context.hasImageContents,true);assert.equal(observed.context.selectionText,'');assert.equal(observed.menu.items.find(item=>item.id==='guest-copy-image')?.enabled,true);assert.equal(observed.menu.items.find(item=>item.id==='guest-copy-selection')?.enabled,false);assert.equal(observed.copies.length,0);report.hostMenuObservation=observed;
  if(inspectHostMenu){
   const fixture=await app.evaluate(()=>globalThis.__publicImageFixture);report.permissions=fixture.permissions;report.blockedOrigins=fixture.blocked;
   assert.equal(fixture.copyCalls.length,0);assert.equal(await guest.evaluate(()=>window.publicImageTest.copyCalls.length),0);assert.equal(await guest.evaluate(()=>window.publicImageTest.pasteCalls),0);
   await guest.screenshot({path:path.join(output,'public-host-menu-inspection.png')});report.screenshot=path.join(output,'public-host-menu-inspection.png');
   phase='shutdown';await shutdown();assert.deepEqual(sources(),sourceBefore);passed=true;phase='complete';return;
  }
 }
 phase='one-public-write';clipboardBefore=metadata();assert.ok(!ownedPids.includes(clipboardBefore.ownerPid),'Fresh test unexpectedly owns the prior clipboard; stop without writing');
 let calls;
 if(hostMenu){
  report.writeAttempted=true;
  await app.evaluate(()=>{const fixture=globalThis.__publicImageFixture,menu=fixture.menus.findLast(menu=>menu.popup&&menu.items.some(item=>item.id==='guest-copy-image'));fixture.hostCopyEnabled=true;globalThis.__publicImageMenus[menu.index].find(item=>item.id==='guest-copy-image').click();});
  calls=await until(()=>app.evaluate(()=>{const calls=globalThis.__publicImageFixture.copyCalls;return calls[0]?.finishedAt?calls:null;}),'one production host-menu copyImageAt call');
  assert.equal(calls[0].id,report.hostMenuObservation.context.id);assert.equal(calls[0].url,pageURL);assert.equal(calls[0].x,report.hostMenuObservation.context.x);assert.equal(calls[0].y,report.hostMenuObservation.context.y);assert.equal(calls[0].focused,true);assert.equal(await guest.evaluate(()=>window.publicImageTest.copyCalls.length),0,'Host-menu copying must not use the authored ClipboardItem button');
 }else{
  await guest.evaluate(()=>{window.publicImageTest.copyEnabled=true;document.querySelector('#copy-public').disabled=false;});
  await guest.locator('#copy-public').click();report.writeAttempted=true;await guest.waitForFunction(()=>window.publicImageTest.copyCalls[0]?.finishedAt);
  calls=await guest.evaluate(()=>window.publicImageTest.copyCalls);assert.equal(calls[0]?.trusted,true);
 }
 report.clipboardWriteCalls=calls.length;assert.equal(calls.length,1);writeRecord=calls[0];assert.equal(writeRecord.resolved,true,writeRecord.error?.message);report.clipboardWritten=true;
 clipboardAfter=await until(async()=>{await ownedProcesses();const value=metadata();if(ownershipObservations.length<64)ownershipObservations.push({...value,at:new Date().toISOString(),ownedPids:[...ownedPids]});if(value.sequence===clipboardBefore.sequence||!ownedPids.includes(value.ownerPid)||value.ownerWindow==='0')return false;return value;},'new clipboard sequence owned by the current test processes; no repeated write',10000);assertOwned(clipboardAfter);
 phase='one-system-paste';await guest.locator('#native-composer').click();pasteBefore=metadata();assertOwned(pasteBefore);assert.ok(sameMetadata(clipboardAfter,pasteBefore),'Clipboard changed before paste; do not inspect it');
 await guest.evaluate(()=>{window.publicImageTest.pasteEnabled=true;});await guest.keyboard.press('Control+V');await guest.waitForFunction(()=>window.publicImageTest.pasteCalls===1);report.clipboardPasteCalls=1;
 pasteAfter=metadata();assertOwned(pasteAfter);assert.ok(sameMetadata(clipboardAfter,pasteAfter),'Clipboard changed during paste; do not decode/save the captured file');
 report.clipboardContentRead=true;pasteRecord=await guest.evaluate(()=>window.finishPublicImagePaste());
 const pastedBytes=Buffer.from(pasteRecord.rgba);delete pasteRecord.rgba;report.pastedRgbaSha256=sha(pastedBytes);
 assert.equal(pasteRecord.trusted,true);assert.equal(pasteRecord.focused,true);assert.equal(pasteRecord.width,width);assert.equal(pasteRecord.height,height);assert.deepEqual(pastedBytes,rgba,'Every pasted RGBA byte must equal the known multi-color source');
 pasteFinal=metadata();assertOwned(pasteFinal);assert.ok(sameMetadata(clipboardAfter,pasteFinal),'Clipboard changed while checking the preview');
 const fixture=await app.evaluate(()=>globalThis.__publicImageFixture);assert.ok(fixture.requests.some(value=>value.allowed&&value.url===pageURL));assert.ok(fixture.requests.some(value=>value.allowed&&value.url===imageURL));if(!hostMenu)assert.ok(fixture.permissions.some(value=>value.kind==='request'&&value.name==='clipboard-sanitized-write'&&value.result===true));report.permissions=fixture.permissions;report.blockedOrigins=fixture.blocked;
 await guest.screenshot({path:path.join(output,'public-copy-paste-preview.png')});report.screenshot=path.join(output,'public-copy-paste-preview.png');
 phase='shutdown';await shutdown();assert.deepEqual(sources(),sourceBefore);passed=true;phase='complete';
}
main().catch(value=>{error=value.stack||String(value);process.exitCode=1;console.error(error);}).finally(async()=>{
 if(app&&guest&&!guest.isClosed())try{const facts=await guest.evaluate(()=>({copyCalls:window.publicImageTest.copyCalls,pasteCalls:window.publicImageTest.pasteCalls}));if(hostMenu)facts.copyCalls=await app.evaluate(()=>globalThis.__publicImageFixture.copyCalls);report.clipboardWriteCalls=facts.copyCalls.length;report.clipboardPasteCalls=facts.pasteCalls;if(!writeRecord)writeRecord=facts.copyCalls[0];}catch{}
 if(app)try{await shutdown();}catch(value){passed=false;process.exitCode=1;error+='\nOwned cleanup: '+value.message;}
 const sourceAfter=sources();if(JSON.stringify(sourceAfter)!==JSON.stringify(sourceBefore)){passed=false;process.exitCode=1;error+='\nSource changed during the fixture';}
 Object.assign(report,{passed,phase,error,exitCode,sourceAfter,clipboardBefore,clipboardAfter,pasteBefore,pasteAfter,pasteFinal,writeRecord,pasteRecord,limitations:[inspectHostMenu?'Trusted enlarged-image right-click and production menu inspection only; no clipboard access or copying.':hostMenu?'One production host-menu copyImageAt call on a known local PNG and one real system Ctrl+V only. The native popup is captured; its production click callback is invoked by the driver.':'One local public PNG ClipboardItem write and one real system Ctrl+V only.','The exact official origin is replaced by a local protocol fixture. No real WhatsApp scripts, account, native message-menu Copy or sending are covered.','For copy runs, pre/post Win32 metadata gates stop on changed or unowned clipboard state; no original clipboard content is read, saved or restored.']});
 fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed,phase,output,result:path.join(output,'results.json'),realWhatsAppMenuCovered:false},null,2));
});
