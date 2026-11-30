'use strict';
// Run only the hash-verified portable copy in external Temp. Its application
// entry, source files and default lazy proxy factory are never replaced.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),net=require('node:net'),assert=require('node:assert/strict'),{createHash}=require('node:crypto'),{execFileSync}=require('node:child_process');
const {socksServer}=require('./fixtures/socks-server.cjs');
const {cleanEnvironment,verifyPayload,within}=require('./package.cjs');
const {nativeState}=require('./signal-desktop.cjs');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label,timeout=12000){let last;const deadline=Date.now()+timeout;while(Date.now()<deadline){try{const value=await fn();if(value)return value;}catch(error){last=error;}await delay(50);}throw last||Error('便携验收超时：'+label);}
function protectedProcess(){const value=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','$p=Get-Process -Id 8624 -ErrorAction SilentlyContinue; if($p){[pscustomobject]@{pid=$p.Id;startedAt=$p.StartTime.ToUniversalTime().ToString("o")}|ConvertTo-Json -Compress}else{"null"}'],{encoding:'utf8',windowsHide:true});return JSON.parse(value.trim());}
async function refused(port){return new Promise(resolve=>{const socket=net.connect({host:'127.0.0.1',port});socket.once('connect',()=>{socket.destroy();resolve(false);});socket.once('error',error=>resolve(error.code==='ECONNREFUSED'));socket.setTimeout(1000,()=>{socket.destroy();resolve(false);});});}
async function verifySignal(app,page,manifest){
  const {candidate,profile,signal}=manifest;
  const parent=await app.evaluate(({BrowserWindow},{candidate,bundles,version})=>{
    const load=process.mainModule.require.bind(process.mainModule);
    const path=load('node:path'),fs=load('node:fs'),digest=load('node:crypto');
    const archive=path.join(candidate,'resources/signal/client/resources/app.asar');
    const metadata=JSON.parse(fs.readFileSync(path.join(archive,'package.json'),'utf8'));
    if(metadata.version!==version||metadata.main!=='bundles/main.js')throw Error('打包 Signal 官方入口或版本不符');
    for(const [name,expected] of Object.entries(bundles)){
      const actual=digest.createHash('sha256').update(fs.readFileSync(path.join(archive,name))).digest('hex');
      if(actual!==expected)throw Error('ASAR 中的 Signal JS 与已验证版本不符：'+name);
    }
    const handle=BrowserWindow.getAllWindows().find(win=>win.webContents.getURL().startsWith('file:')).getNativeWindowHandle();
    return {pid:process.pid,handle:(handle.length===8?handle.readBigUInt64LE():handle.readUInt32LE()).toString()};
  },{candidate,bundles:signal.bundles,version:signal.version});
  await page.getByTestId('nav-home').click();
  const card=page.getByTestId('platform-signal');
  const update=card.getByRole('button',{name:'更新 Signal',exact:true});
  assert.equal(await update.isEnabled(),true);
  assert.equal(await update.getAttribute('title'),'Signal '+signal.version);
  await card.locator('[data-add-platform="signal"]').click();
  await page.getByTestId('account-name').fill('Public package verification');
  await page.getByTestId('account-save').click();
  // Saving selects the new account and can wait for the first Signal launch.
  // Surface an actual save error immediately and allow the normal startup deadline.
  const startupTimeout=100000;
  await page.waitForFunction(()=>{
    const error=document.querySelector('#account-form #modal-error');
    if(error&&!error.hidden&&error.textContent.trim())throw Error(error.textContent.trim());
    const form=document.querySelector('#account-form');
    return !form||!form.getClientRects().length;
  },null,{timeout:startupTimeout});
  const state=await page.evaluate(()=>free.invoke('getState'));
  const account=state.accounts.find(item=>item.id===state.selectedId);
  assert.equal(account?.platform,'signal');
  await page.getByTestId('nav-workspace').click();
  await page.waitForFunction(()=>{
    if(currentView.error)throw Error(currentView.error);
    return document.querySelector('#signal-session-status')?.textContent==='请在 Signal 中关联设备';
  },null,{timeout:startupTimeout});
  const expectedClient=path.join(candidate,'resources/signal/client/Signal.exe'),expectedHelper=path.join(candidate,'resources/signal/SignalWindowHost.exe');
  const presentation=await until(()=>{
    const {processes,windows}=nativeState(parent);
    const fromFile=(item,file)=>item.ExecutablePath&&fs.realpathSync.native(item.ExecutablePath).toLowerCase()===fs.realpathSync.native(file).toLowerCase();
    const child=processes.find(item=>fromFile(item,expectedClient));
    const helper=processes.find(item=>fromFile(item,expectedHelper));
    const window=child&&windows.find(item=>item.pid===child.ProcessId&&item.visible&&item.bounds.width>0&&item.bounds.height>0);
    return window&&helper&&{child:child.ExecutablePath,childPid:child.ProcessId,helper:helper.ExecutablePath,helperPid:helper.ProcessId,bounds:window.bounds};
  },'隔离 Flyme 的可见已嵌入 Signal 窗口',20000);
  const accountProfile=path.join(profile,'signal',createHash('sha256').update(account.id).digest('hex'));
  assert.ok(fs.statSync(accountProfile).isDirectory());
  await page.evaluate(id=>free.invoke('suspendAccount',{id}),account.id);
  return {version:signal.version,bundles:signal.bundles,unlinked:true,accountProfile,...presentation};
}
async function main(){
  assert.ok(process.argv[2]&&process.argv[3],'由 tests/package.cjs 提供冻结manifest及独立结果文件');
  const manifest=JSON.parse(fs.readFileSync(path.resolve(process.argv[2]),'utf8')),reportFile=path.resolve(process.argv[3]);
  const {candidate,external,cwd,profile,sourceRoot}=manifest,checks=[],errors=[],hits=[],blockedRequests=[],responses=[];
  const report={passed:false,candidate,external,cwd,profile,checks,errors,hits,blockedRequests,responses,originalExecuted:false,realDataTouched:false,realProxyUsed:false,externalMessagesSent:false,osSettingsChanged:false};
  let app,page,target,socks,watchdog,exitCode=null,protectedBefore,originalConfigureRestored=false;
  const invoke=(action,input={})=>page.evaluate(({action,input})=>free.invoke(action,input),{action,input});
  try{
    assert.equal(fs.realpathSync(process.cwd()),fs.realpathSync(cwd));
    assert.equal(within(fs.realpathSync(os.tmpdir()),fs.realpathSync(external)),true);assert.equal(within(sourceRoot,external),false);
    assert.equal(path.dirname(candidate),external);assert.equal(path.dirname(cwd),external);assert.equal(path.dirname(profile),external);assert.equal(fs.existsSync(profile),false);
    verifyPayload(candidate,manifest);protectedBefore=protectedProcess();report.protectedBefore=protectedBefore;
    target=http.createServer((request,response)=>{hits.push({path:request.url,method:request.method});response.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'});response.end('<!doctype html><meta charset="utf-8"><h1 id="loaded">packaged SOCKS fixture</h1><div id="draft" contenteditable="true"></div>');});
    await new Promise((resolve,reject)=>{target.once('error',reject);target.listen(0,'127.0.0.1',resolve);});
    const hostname='packaged-socks-fixture.invalid',port=target.address().port;
    socks=await socksServer({username:'package-fixture',password:' public%@ package password ',mapHost:host=>{assert.ok([hostname,'127.0.0.1'].includes(host),'只允许本地自有fixture目标');return '127.0.0.1';}});
    let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
    const env={...cleanEnvironment(),FREE_REBUILD_DATA_DIR:profile};
    app=await pw._electron.launch({executablePath:path.join(candidate,'Free-Rebuild.exe'),cwd,env,timeout:30000,args:['--disable-background-networking','--disable-component-update','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']});
    const child=app.process();assert.notEqual(child.pid,8624);report.ownPid=child.pid;child.once('exit',code=>exitCode=code);
    watchdog=setTimeout(()=>{report.runtimeTimedOut=true;if(child.exitCode===null)child.kill();},manifest.signal?220000:60000);
    app.context().on('response',response=>{const url=new URL(response.url());if([hostname,'127.0.0.1'].includes(url.hostname)&&Number(url.port)===port)responses.push({url:response.url(),status:response.status()});});
    await app.context().route(/^https?:\/\//,route=>{const url=new URL(route.request().url());if([hostname,'127.0.0.1'].includes(url.hostname)&&Number(url.port)===port)return route.continue();blockedRequests.push(url.origin+url.pathname);return route.abort('blockedbyclient');});
    page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message));await page.getByTestId('platform-custom').waitFor();
    const state=await invoke('getState');assert.equal(path.resolve(state.runtime.dataDir),profile);assert.deepEqual(state.accounts,[]);assert.equal(state.runtime.electron,manifest.electron);assert.equal(state.runtime.version,manifest.version);
    const identity=await app.evaluate(({app},candidate)=>{const path=process.mainModule.require('node:path');return {executable:process.execPath,cwd:process.cwd(),appPath:app.getAppPath(),nodePath:process.env.NODE_PATH||'',nodeOptions:process.env.NODE_OPTIONS||'',runAsNode:process.env.ELECTRON_RUN_AS_NODE||'',freeDebug:process.env.FREE_REBUILD_DEBUG_PORT||'',readOnly:process.env.FREE_REBUILD_READONLY_INSPECTION||'',metadata:process.env.FREE_REBUILD_METADATA_INSPECTION||'',loadedMain:!!process.mainModule.require('node:module')._cache[path.join(candidate,'src/main.cjs')]};},candidate);
    assert.equal(path.resolve(identity.executable),path.join(candidate,'Free-Rebuild.exe'));assert.equal(path.resolve(identity.cwd),cwd);assert.equal(path.resolve(identity.appPath),path.join(candidate,'resources/app'));assert.equal(identity.loadedMain,true);
    for(const name of ['nodePath','nodeOptions','runAsNode','freeDebug','readOnly','metadata'])assert.equal(identity[name],'','运行环境未清除：'+name);report.identity=identity;checks.push('external-copy-executable-cwd-app-entry-isolated-data-and-clean-environment');
    const nativeFixture=require('./fixtures/telegram-deployment-fixture.cjs')('renamed').nativeModule;
    report.telegramDiscovery=await app.evaluate(async(_electron,{candidate,source})=>{
      const path=process.mainModule.require('node:path'),requireLocal=process.mainModule.require('node:module').createRequire(path.join(candidate,'src/telegram-module-service.cjs'));
      const {TelegramModuleService}=requireLocal('./telegram-module-service.cjs'),service=new TelegramModuleService();
      try {
        const contract=await service.resolve('https://web.telegram.org/a/assets/InputText-public-package.js',async()=>new Response(source));
        return {acornResolved:requireLocal.resolve('acorn'),exports:contract.exports,capabilities:contract.capabilities,workersRemaining:service.workers.size};
      }finally{service.close();}
    },{candidate,source:nativeFixture});
    assert.equal(within(path.join(candidate,'node_modules/acorn'),report.telegramDiscovery.acornResolved),true);
    assert.equal(report.telegramDiscovery.exports.getGlobal,'getPublicStore');assert.equal(report.telegramDiscovery.capabilities.context,true);assert.equal(report.telegramDiscovery.capabilities.arrivals,true);assert.equal(report.telegramDiscovery.workersRemaining,0);
    checks.push('packaged-Telegram-worker-loads-local-acorn-and-discovers-renamed-public-module');
    // Observe production configure results, preserving the real Session,
    // authentication callback and default import('proxy-chain') factory.
    const resolution=await app.evaluate((_electron,candidate)=>{
      const requireModule=process.mainModule.require.bind(process.mainModule),path=requireModule('node:path'),{SessionProxyRouter}=requireModule(path.join(candidate,'src/session-proxy.cjs'));
      const fixture=global.__packagedRuntimeFixture={records:new Map(),original:SessionProxyRouter.prototype.configure};
      SessionProxyRouter.prototype.configure=async function(ses,account){const snapshot=await fixture.original.call(this,ses,account);fixture.records.set(account.id,{router:this,ses,snapshot});return snapshot;};
      fixture.restore=()=>{SessionProxyRouter.prototype.configure=fixture.original;};
      return requireModule('node:module').createRequire(path.join(candidate,'src/session-proxy.cjs')).resolve('proxy-chain');
    },candidate);
    assert.equal(within(path.join(candidate,'node_modules/proxy-chain'),resolution),true);report.proxyChainResolved=resolution;
    await invoke('saveSettings',{translation:{provider:'none'},messageSound:false,messageNotice:'off',clientCloseType:2});
    const goodURL=`http://${hostname}:${port}/http-native`,good=await invoke('saveAccount',{platform:'custom',name:'Public packaged SOCKS fixture',url:goodURL,proxy:{enabled:true,server:`socks5://127.0.0.1:${socks.port}`,username:'package-fixture',password:' public%@ package password '}}),goodId=good.selectedId;
    await page.getByTestId('nav-workspace').click();
    const goodGuest=await until(()=>app.context().pages().find(value=>value!==page&&!value.isClosed()&&value.url()===goodURL),'真实账号网页通过SOCKS加载');await goodGuest.locator('#loaded').waitFor();assert.ok(hits.some(hit=>hit.path==='/http-native'));
    const bridgeEvidence=await app.evaluate(async(_electron,{id,resolution})=>{const record=global.__packagedRuntimeFixture.records.get(id);if(!record)throw Error('生产configure未完成');const bridge=record.router.configuration(record.ses).bridge;if(!bridge)throw Error('生产认证SOCKS桥未创建');const {Server}=process.mainModule.require(resolution);return {serverFromPackagedModule:bridge.server instanceof Server,defaultLazyFactory:record.router.makeServer.toString().includes("import('proxy-chain')"),port:bridge.server.port,rule:await record.ses.resolveProxy('http://packaged-socks-fixture.invalid/'),storagePath:record.ses.storagePath};},{id:goodId,resolution});
    assert.equal(bridgeEvidence.serverFromPackagedModule,true);assert.equal(bridgeEvidence.defaultLazyFactory,true);assert.equal(bridgeEvidence.rule,`PROXY 127.0.0.1:${bridgeEvidence.port}`);assert.equal(within(profile,bridgeEvidence.storagePath),true);report.bridge=bridgeEvidence;checks.push('production-session-proxy-lazy-imports-packaged-proxy-chain-native-HTTP-and-login');
    const issue=async(id,method,host,route)=>app.evaluate(async(_electron,{id,method,host,route,port})=>{
      const {router,ses,snapshot}=global.__packagedRuntimeFixture.records.get(id),bridge=router.configuration(ses).bridge,credentials=router.credentials({session:ses,proxy:snapshot,configuredProxy:snapshot,isCurrent:true,authInfo:{isProxy:true,host:'127.0.0.1',port:bridge.server.port}});
      if(!credentials)throw Error('生产环回代理凭据不可用');
      return new Promise((resolve,reject)=>{
        const request=process.mainModule.require('node:http').request({host:'127.0.0.1',port:bridge.server.port,method,path:method==='CONNECT'?host+':'+port:'http://'+host+':'+port+route,headers:{'Proxy-Authorization':'Basic '+Buffer.from(credentials.username+':'+credentials.password).toString('base64')},agent:false});
        request.setTimeout(5000,()=>request.destroy(Error('package proxy fixture timeout')));request.once('error',reject);
        request.once('response',response=>{let body='';response.on('data',chunk=>body+=chunk);response.once('end',()=>resolve({status:response.statusCode,expectedBody:body.includes('packaged SOCKS fixture')}));});
        request.once('connect',(response,socket,head)=>{if(response.statusCode!==200){socket.destroy();resolve({status:response.statusCode,expectedBody:false});return;}let body=head.toString();socket.setTimeout(5000,()=>socket.destroy(Error('package tunnel fixture timeout')));socket.once('error',reject);socket.on('data',chunk=>body+=chunk);socket.once('end',()=>resolve({status:response.statusCode,expectedBody:body.includes('packaged SOCKS fixture')}));socket.write('GET '+route+' HTTP/1.1\r\nHost: '+host+'\r\nConnection: close\r\n\r\n');});request.end();
      });
    },{id,method,host,route,port});
    const dnsConnections=()=>socks.events.filter(event=>event.type==='connect'&&event.host===hostname&&event.atyp===3).length;
    const beforeHTTP=dnsConnections(),successfulHTTP=await issue(goodId,'GET',hostname,'/http-raw');assert.ok(dnsConnections()>beforeHTTP,'HTTP必须把域名交给SOCKS解析');
    const beforeCONNECT=dnsConnections(),successfulCONNECT=await issue(goodId,'CONNECT',hostname,'/connect-raw');assert.ok(dnsConnections()>beforeCONNECT,'CONNECT必须把域名交给SOCKS解析');
    assert.deepEqual(successfulHTTP,{status:200,expectedBody:true});assert.deepEqual(successfulCONNECT,{status:200,expectedBody:true});
    assert.ok(socks.events.filter(event=>event.type==='connect'&&event.host===hostname&&event.atyp===3).length>=3);assert.ok(hits.some(hit=>hit.path==='/connect-raw'));report.http=successfulHTTP;report.connect=successfulCONNECT;checks.push('actual-packaged-bridge-HTTP-and-CONNECT-preserve-remote-DNS-domain-ATYP');
    await new Promise((resolve,reject)=>{http.get(`http://127.0.0.1:${port}/direct-control`,response=>{response.resume();response.once('end',resolve);}).once('error',reject);});assert.ok(hits.some(hit=>hit.path==='/direct-control'));
    const badURL=`http://127.0.0.1:${port}/wrong-native`,bad=await invoke('saveAccount',{platform:'custom',name:'Public wrong SOCKS credentials',url:badURL,proxy:{enabled:true,server:`socks5://127.0.0.1:${socks.port}`,username:'package-fixture',password:'wrong-public-fixture'}}),badId=bad.selectedId;
    await until(()=>socks.events.some(event=>event.type==='auth'&&!event.accepted),'错误认证被真实SOCKS服务拒绝');
    await until(()=>responses.some(response=>response.url===badURL&&response.status>=500),'原生guest收到错误认证失败响应');
    await until(()=>app.evaluate((_electron,id)=>!!global.__packagedRuntimeFixture.records.get(id),badId),'错误账号的生产代理配置');
    const failedHTTP=await issue(badId,'GET','127.0.0.1','/wrong-http'),failedCONNECT=await issue(badId,'CONNECT','127.0.0.1','/wrong-connect');
    assert.ok(failedHTTP.status>=500);assert.equal(failedHTTP.expectedBody,false);assert.ok(failedCONNECT.status>=500);assert.equal(failedCONNECT.expectedBody,false);
    await delay(250);assert.equal(hits.some(hit=>hit.path?.startsWith('/wrong-')),false,'错误认证不得绕过代理直连已证明可达的环回目标');report.wrongAuthentication={http:failedHTTP,connect:failedCONNECT,noDirectTargetHits:true,directPositiveControl:true};checks.push('wrong-authentication-HTTP-CONNECT-and-native-guest-never-fallback-direct');
    const badPort=await app.evaluate((_electron,id)=>global.__packagedRuntimeFixture.records.get(id).router.configuration(global.__packagedRuntimeFixture.records.get(id).ses).bridge.server.port,badId);assert.notEqual(badPort,bridgeEvidence.port);
    await app.evaluate(()=>global.__packagedRuntimeFixture.restore());originalConfigureRestored=true;
    if(manifest.signal){
      report.signal=await verifySignal(app,page,manifest);
      checks.push('packaged-Signal-matches-verified-bundles-handshakes-and-displays-a-visible-embedded-window-from-external-installation');
    }
    assert.deepEqual(errors,[]);await app.evaluate(({app})=>app.quit());await until(()=>exitCode!==null,'正常退出');assert.equal(exitCode,0);app=null;
    await until(()=>refused(bridgeEvidence.port),'正确账号代理监听释放');await until(()=>refused(badPort),'错误账号代理监听释放');report.exitCode=exitCode;checks.push('normal-packaged-quit-exits-zero-and-releases-all-session-proxy-listeners');
    for(const [file,digest]of Object.entries({...manifest.source,...manifest.dependencyFiles}))assert.equal(createHash('sha256').update(fs.readFileSync(path.join(candidate,file))).digest('hex'),digest,'运行改写源码或依赖：'+file);
    assert.equal(fs.existsSync(path.join(candidate,'data')),false);assert.equal(fs.existsSync(path.join(manifest.target,'data')),false);assert.deepEqual(protectedProcess(),protectedBefore);report.passed=true;
  }catch(error){
    report.error=error.stack;process.exitCode=1;console.error(error.stack);
    if(app)report.failureMain=await app.evaluate(({BrowserWindow})=>{
      const requireModule=process.mainModule.require.bind(process.mainModule),path=requireModule('node:path'),files=Object.keys(requireModule('node:module')._cache),main=files.find(file=>file.endsWith(path.join('src','main.cjs')));
      return {main,expected:main?requireModule('node:url').pathToFileURL(path.join(path.dirname(main),'renderer','index.html')).href:null,windows:BrowserWindow.getAllWindows().map(win=>({url:win.webContents.getURL(),mainFrameURL:win.webContents.mainFrame.url}))};
    }).catch(value=>({error:value.message}));
    if(page&&!page.isClosed()){
      report.failurePage=await page.evaluate(()=>({url:location.href,title:document.title,text:document.body?.innerText.slice(0,3000),testIds:[...document.querySelectorAll('[data-testid]')].map(node=>node.dataset.testid)})).catch(value=>({error:value.message}));
      await page.screenshot({path:reportFile+'.png'}).catch(()=>{});
    }
  }
  finally{
    clearTimeout(watchdog);
    if(app){if(!originalConfigureRestored)await app.evaluate(()=>global.__packagedRuntimeFixture?.restore()).catch(()=>{});await app.close().catch(()=>{});}
    if(socks){report.socksEvents=socks.events;await socks.close();}
    if(target){target.closeAllConnections();await new Promise(resolve=>target.close(resolve));}
    report.exitCode=exitCode;report.protectedAfter=protectedProcess();if(protectedBefore!==undefined&&JSON.stringify(report.protectedAfter)!==JSON.stringify(protectedBefore)){report.passed=false;report.protectedProcessChanged=true;process.exitCode=1;}
    fs.writeFileSync(reportFile,JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,checks,reportFile},null,2));
  }
}
if(require.main===module)main().catch(error=>{console.error(error.stack);process.exitCode=1;});
