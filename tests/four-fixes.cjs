'use strict';
// Only the rewritten app, isolated profiles and loopback fixture data run here.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),{createHash}=require('node:crypto');
let playwright;try{playwright=require('playwright');}catch{playwright=require(process.env.FREE_PLAYWRIGHT_PATH||'C:\\Users\\Administrator\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\node\\node_modules\\playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output','four-fixes');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile');fs.mkdirSync(profile);
const sourceFiles=fs.readdirSync(path.join(root,'src'),{recursive:true}).filter(file=>/\.(?:cjs|js|html|css|wav)$/i.test(file)).map(file=>'src/'+file.replace(/\\/g,'/')).sort();
const hashes=()=>Object.fromEntries(sourceFiles.map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const startingSourceHashes=hashes(),checks=[],failed=[],pageErrors=[],proxyChecks=[],screenshots=[],network=[];
let app,page,server,endpoint,phase='startup',applicationExitCode=null;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(callback,timeout=12000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{const value=await callback();if(value)return value;}catch(error){last=error;}await delay(60);}throw last||new Error('等待超时：'+phase);}
const state=()=>page.evaluate(()=>window.free.invoke('getState'));
const call=(action,payload)=>page.evaluate(([action,payload])=>window.free.invoke(action,payload),[action,payload]);
function pass(id,detail){checks.push({id,detail});console.log('PASS '+id+' '+detail);}
async function guestContents(id){return app.evaluate(({webContents},id)=>{const c=webContents.getAllWebContents().find(c=>c.session.storagePath?.endsWith(id));return c?{id:c.id,storagePath:c.session.storagePath}:null;},id);}
async function addDemo(name){
  const before=new Set(app.context().pages());await page.getByTestId('nav-home').click();await page.getByTestId('platform-demo').getByRole('button').click();await page.getByTestId('account-name').fill(name);await page.getByTestId('account-save').click();await until(()=>page.locator('#modal').evaluate(el=>!el.open));
  const id=(await state()).selectedId,target=await until(()=>app.context().pages().find(p=>p!==page&&!before.has(p)&&!p.isClosed()));await target.locator('#message').waitFor();await target.evaluate(id=>localStorage.setItem('fixes-account-id',id),id);
  await until(()=>page.evaluate(()=>currentView.chatStatus?.adapter==='demo'&&!!currentView.conversationKey));return {id,page:target};
}
async function message(target,text,prepend=false){await target.page.evaluate(({text,prepend})=>{const el=document.createElement('div');el.className='message';el.dataset.messageId=text;el.textContent=text;document.querySelector('#messages')[prepend?'prepend':'append'](el);},{text,prepend});}
async function focus(){await app.evaluate(({BrowserWindow})=>{const w=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/renderer/index.html'));w.show();w.focus();});await until(()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/renderer/index.html')).isFocused()));}
async function settings(patch){await call('saveSettings',patch);await until(async()=>{const saved=(await state()).settings;return Object.entries(patch).every(([key,value])=>saved[key]===value);});}
async function shot(name){await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));const url=await app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].capturePage()).toDataURL());fs.writeFileSync(path.join(output,name),Buffer.from(url.split(',')[1],'base64'));screenshots.push(name);}
async function loginProbe(id,challenge,retired=false){
  const result=await app.evaluate(({webContents},{id,challenge,retired})=>{
    const contents=retired?globalThis.fixesRetiredContents:webContents.getAllWebContents().find(c=>c.session.storagePath?.endsWith(id));if(!contents)throw new Error('fixture webContents missing');
    let called=false,credentialPassed=false,prevented=false,argsCount=-1;
    contents.emit('login',{preventDefault(){prevented=true;}},{},challenge,(...args)=>{called=true;argsCount=args.length;credentialPassed=args[0]==='fixture-proxy-user'&&args[1]==='fixture-proxy-password';});
    return {called,argsCount,credentialPassed,prevented};
  },{id,challenge,retired});proxyChecks.push({id,challenge,retired,...result});return result;
}
async function main(){
  server=http.createServer((req,res)=>{network.push(req.url);res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><title>Four fixes local fixture</title><body><h1>Local fixture</h1><input id="fixture-input"></body>');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));endpoint='http://127.0.0.1:'+server.address().port;
  const debugPort=await new Promise(resolve=>{const probe=http.createServer();probe.listen(0,'127.0.0.1',()=>{const p=probe.address().port;probe.close(()=>resolve(p));});});
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile,FREE_REBUILD_DEBUG_PORT:String(debugPort)};delete env.ELECTRON_RUN_AS_NODE;
  app=await playwright._electron.launch({executablePath:path.join(root,'runtime','electron.exe'),cwd:root,env,timeout:25000});page=await app.firstWindow();page.on('pageerror',e=>pageErrors.push(e.message));await page.getByTestId('platform-demo').waitFor();assert.equal(path.resolve((await state()).runtime.dataDir),profile);
  const a=await addDemo('Fixes A'),b=await addDemo('Fixes B');
  await focus();
  await page.evaluate(()=>{window.fixtureNotices=[];free.onNotice(value=>window.fixtureNotices.push(value));});
  await message(a,'Public incoming message');await message(b,'Public second message');await delay(400);
  assert.equal(Object.hasOwn((await state()).runtime,'newMessages'),false);
  assert.deepEqual(await page.evaluate(()=>window.fixtureNotices),[]);
  pass('no-duplicate-reminders','新来信不制造宿主本地观察计数或重复提示音；平台权威未读另由 WA/TG 专项验证');
  phase='proxy-auth-scope';await page.getByTestId('nav-settings').click();const before=new Set((await state()).accounts.map(x=>x.id));await call('saveAccount',{platform:'custom',name:'Proxy scope fixture',url:endpoint,proxy:{enabled:false,server:endpoint,username:'fixture-proxy-user',password:'fixture-proxy-password'}});const proxyAccount=(await state()).accounts.find(x=>!before.has(x.id));await page.getByTestId('nav-workspace').click();await until(()=>guestContents(proxyAccount.id));
  const challenge={isProxy:true,host:'127.0.0.1',port:server.address().port};const disabled=await loginProbe(proxyAccount.id,challenge);assert.equal(disabled.called,true);assert.equal(disabled.credentialPassed,false);assert.equal(disabled.argsCount,0);
  await call('saveAccount',{...(await state()).accounts.find(x=>x.id===proxyAccount.id),proxy:{enabled:true,server:endpoint,username:'fixture-proxy-user'}});await until(async()=>{const info=await guestContents(proxyAccount.id);return info&&await app.evaluate(({webContents},{id,endpoint})=>{const contents=webContents.fromId(id);return contents.getURL().startsWith(endpoint)&&!contents.isLoading();},{id:info.id,endpoint});});
  const matching=await loginProbe(proxyAccount.id,challenge);assert.equal(matching.credentialPassed,true);
  for(const wrong of [{...challenge,host:'other-proxy.test'},{...challenge,port:server.address().port+1}]){const result=await loginProbe(proxyAccount.id,wrong);assert.equal(result.called,true);assert.equal(result.credentialPassed,false);assert.equal(result.argsCount,0);}
  const webAuth=await loginProbe(proxyAccount.id,{...challenge,isProxy:false});assert.equal(webAuth.called,false);
  await app.evaluate(({webContents},id)=>{globalThis.fixesRetiredContents=webContents.getAllWebContents().find(c=>c.session.storagePath?.endsWith(id));},proxyAccount.id);await call('suspendAccount',{id:proxyAccount.id});const retired=await loginProbe(proxyAccount.id,challenge,true);assert.equal(retired.credentialPassed,false);assert.equal(retired.argsCount,0);pass('proxy-auth-scope','真实Electron login监听仅向已启用且生效地址匹配的代理交凭据；关闭、异址/端口、网站和退休view挑战不使用保存凭据');
  await call('deleteAccount',{id:proxyAccount.id});assert.equal((await state()).runtime.nativeUnread[proxyAccount.id],undefined);assert.deepEqual(pageErrors,[]);
  phase='shutdown';const child=app.process();await settings({clientCloseType:2});assert.equal((await state()).settings.clientCloseType,2,'退出检查先显式选择原退出系统策略');await call('window',{command:'close'});await until(()=>child.exitCode!==null,10000);applicationExitCode=child.exitCode;assert.equal(applicationExitCode,0);app=null;
}
main().catch(async error=>{failed.push({id:phase,error:error.message,stack:error.stack});if(page&&!page.isClosed())try{await shot('failure.png');}catch{}process.exitCode=1;console.error(error.stack);}).finally(async()=>{
  if(app)await app.close().catch(()=>{});if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  const sourceHashes=hashes(),sourceChangedDuringRun=sourceFiles.filter(file=>sourceHashes[file]!==startingSourceHashes[file]);if(sourceChangedDuringRun.length)failed.push({id:'source-stability',files:sourceChangedDuringRun});
  const report={passed:!failed.length,checkedAt:new Date().toISOString(),profile,startingSourceHashes,sourceHashes,sourceChangedDuringRun,checks,failed,pageErrors,proxyChecks,screenshots,network,applicationExitCode,limitations:['No real platform, real proxy credential, API or original executable is used.']};fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));if(!report.passed)process.exitCode=1;
});
