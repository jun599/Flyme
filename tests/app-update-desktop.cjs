'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {updateCacheDirectory}=require('../src/app-update.cjs');
let playwright;try{playwright=require('playwright');}catch{playwright=require(process.env.FREE_PLAYWRIGHT_PATH||'C:\\Users\\Administrator\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\node\\node_modules\\playwright');}
const root=path.resolve(__dirname,'..'),output=path.join(root,'output','app-update-desktop');fs.mkdirSync(output,{recursive:true});
const run=fs.mkdtempSync(path.join(output,'run-')),runtime=path.join(run,'runtime'),profile=path.join(run,'profile'),config=path.join(run,'mode.txt'),handoff=path.join(run,'handoff.json');fs.mkdirSync(runtime);fs.mkdirSync(profile);
const checks=[],errors=[],requests=[],bytes=Buffer.concat([Buffer.from('MZ'),Buffer.alloc(65536,1)]),hash=crypto.createHash('sha256').update(bytes).digest('hex');
let electronApp,server;
function verifyReopenDuringInstall(executable,temp,env){
  const cache=updateCacheDirectory(temp,root);
  fs.mkdirSync(cache,{recursive:true});
  const lock=path.join(cache,'installing.lock');
  const command=`
$ErrorActionPreference='Stop'
$lock=[IO.File]::Open($env:FLYME_TEST_LOCK,'OpenOrCreate','ReadWrite','None')
try {
  $child=Start-Process -FilePath $env:FLYME_TEST_EXE -WorkingDirectory $env:FLYME_TEST_CWD -WindowStyle Hidden -Wait -PassThru
  exit $child.ExitCode
} finally { $lock.Dispose() }`;
  const ps=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  const result=spawnSync(ps,['-NoProfile','-NonInteractive','-Command',command],{
    env:{...env,FLYME_TEST_LOCK:lock,FLYME_TEST_EXE:executable,FLYME_TEST_CWD:runtime},
    encoding:'utf8',windowsHide:true,timeout:30000
  });
  if(result.error)throw result.error;
  assert.equal(result.status,0,result.stderr);
  assert.equal(fs.readFileSync(path.join(temp,'reopen-entry.txt'),'utf8'),executable);
  assert.deepEqual(fs.readdirSync(profile),[],'reopening during installation must exit before touching the profile');
  checks.push('reopened-installed-executable-exits-before-opening-profile-while-worker-holds-lock');
}
async function main(){
  for(const entry of fs.readdirSync(path.join(root,'runtime'),{withFileTypes:true})){
    const from=path.join(root,'runtime',entry.name),to=path.join(runtime,entry.name);if(entry.isFile()&&!['debug.log','runtime-source.json'].includes(entry.name))fs.linkSync(from,to);else if(entry.name==='locales')fs.cpSync(from,to,{recursive:true});
  }
  fs.mkdirSync(path.join(runtime,'resources','app'),{recursive:true});
  fs.writeFileSync(path.join(runtime,'resources','app','package.json'),JSON.stringify({name:'flyme-update-fixture',version:require('../package.json').version,main:'index.cjs'}));
  fs.writeFileSync(path.join(runtime,'resources','app','index.cjs'),`
const fs=require('node:fs'),path=require('node:path');const update=require(${JSON.stringify(path.join(root,'src','app-update.cjs'))});const Base=update.AppUpdate;
const {app}=require('electron');app.setPath('temp',process.env.FLYME_TEST_TEMP);
if(process.env.FLYME_TEST_LOCK){if(!app.isPackaged)throw Error('Expected packaged executable');fs.writeFileSync(path.join(app.getPath('temp'),'reopen-entry.txt'),process.execPath);setTimeout(()=>app.exit(12),8000);}
update.AppUpdate=class extends Base {constructor(options){super({...options,supported:true,cacheDirectory:path.join(process.env.FREE_REBUILD_DATA_DIR,'update-cache'),inspect:async()=>{},fetchImpl:(url,options)=>fetch(process.env.FREE_UPDATE_FIXTURE_ENDPOINT+(url===update.FEED?'/latest':'/installer'),options),prepare:async plan=>fs.writeFileSync(process.env.FREE_UPDATE_FIXTURE_HANDOFF,JSON.stringify(plan)),quit:()=>fs.writeFileSync(process.env.FREE_UPDATE_FIXTURE_HANDOFF+'.quit','quit')});}};
require(${JSON.stringify(path.join(root,'src','main.cjs'))});
`);
  fs.writeFileSync(config,'current');
  server=http.createServer((req,res)=>{
    requests.push({url:req.url,cookie:req.headers.cookie,authorization:req.headers.authorization});const mode=fs.readFileSync(config,'utf8');
    if(req.url==='/latest'){
      const version=mode==='current'?require('../package.json').version:'9.0.0';res.setHeader('Content-Type','application/json');res.end(JSON.stringify({version,platform:'win32',arch:'x64',packageType:'installer',url:`downloads/Flyme-${version}-windows-x64-setup.exe`,size:bytes.length,sha256:mode==='bad-hash'?'0'.repeat(64):hash}));return;
    }
    res.setHeader('Content-Length',bytes.length);let offset=0;const send=()=>{if(res.destroyed)return;if(offset===bytes.length){res.end();return;}const end=Math.min(offset+16384,bytes.length);res.write(bytes.subarray(offset,end));offset=end;setTimeout(send,160);};send();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile,FREE_UPDATE_FIXTURE_ENDPOINT:`http://127.0.0.1:${server.address().port}`,FREE_UPDATE_FIXTURE_HANDOFF:handoff};delete env.ELECTRON_RUN_AS_NODE;delete env.FREE_REBUILD_READONLY_INSPECTION;delete env.FREE_REBUILD_METADATA_INSPECTION;delete env.FREE_REBUILD_DEBUG_PORT;
  const executable=path.join(runtime,'Free-Rebuild.exe'),temp=path.join(run,'temp');
  fs.renameSync(path.join(runtime,'electron.exe'),executable);fs.mkdirSync(temp);env.FLYME_TEST_TEMP=temp;
  verifyReopenDuringInstall(executable,temp,env);
  electronApp=await playwright._electron.launch({executablePath:executable,cwd:root,env});const page=await electronApp.firstWindow();page.on('pageerror',error=>errors.push(error.message));await page.waitForSelector('#restart-update:not(:disabled)');
  const button=page.locator('#restart-update'),brand=page.locator('.window-brand');assert.equal(await button.textContent(),'重启更新');const bounds=await button.boundingBox(),brandBounds=await brand.boundingBox();assert(bounds.x>=brandBounds.x+brandBounds.width);assert.equal(bounds.y+Math.round(bounds.height/2),15);
  assert.equal(await button.evaluate(node=>getComputedStyle(node).webkitAppRegion),'no-drag');await page.screenshot({path:path.join(run,'button.png')});checks.push('button-right-of-version-in-nondraggable-titlebar');
  await button.focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('#toast').textContent.includes('当前版本无需更新'));assert.equal(fs.existsSync(handoff),false);checks.push('keyboard-check-current-version-does-not-exit');
  fs.writeFileSync(config,'bad-hash');await button.click();await page.waitForFunction(()=>document.querySelector('#restart-update').textContent==='重试更新');assert.equal(await button.isEnabled(),true);assert.equal(fs.existsSync(handoff),false);assert.match(await page.locator('#toast').textContent(),/校验失败/);checks.push('checksum-failure-visible-and-retryable-without-handoff');
  fs.writeFileSync(config,'success');await button.click();await page.waitForFunction(()=>document.querySelector('#restart-update').textContent.startsWith('下载 '));assert.equal(await button.isDisabled(),true);await page.waitForFunction(()=>document.querySelector('#restart-update').textContent==='安装中…');assert.equal(fs.existsSync(handoff+'.quit'),true);const plan=JSON.parse(fs.readFileSync(handoff,'utf8'));assert.equal(plan.version,'9.0.0');assert.equal(plan.sha256,hash);assert.deepEqual(fs.readFileSync(plan.installer),bytes);checks.push('retry-download-progress-verified-package-handoff-and-quit-wiring');
  assert(requests.every(r=>!r.cookie&&!r.authorization));assert.deepEqual(errors,[]);fs.writeFileSync(path.join(run,'results.json'),JSON.stringify({passed:true,checks,errors,scope:'Actual desktop + trusted IPC + production download controller through loopback fixture; registration preflight and installer launch replaced explicitly; Windows worker tested separately',screenshot:path.join(run,'button.png')},null,2));console.log('PASS: '+checks.join('\nPASS: '));console.log('Results: '+path.join(run,'results.json'));
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{if(electronApp)await electronApp.close();if(server)await new Promise(resolve=>server.close(resolve));});
