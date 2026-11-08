'use strict';
// Production host/core/ChatBridge/preload and actual quickbar controls. Only the
// Google fetch transport is mocked; authored exact-origin pages use fresh data.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const {Store}=require('../src/core.cjs');
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/quick-google-incoming-20261102');
fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),stateFile=path.join(profile,'state.json');
const sources=['src/main.cjs','src/core.cjs','src/chat-bridge.cjs','src/chat-preload.cjs','src/renderer/app.js','src/renderer/index.html','src/permissions.cjs','tests/fixtures/wa-current.html','tests/quick-google-incoming.cjs'];
const hashes=()=>Object.fromEntries(sources.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const report={passed:false,output,profile,sourcesBefore:hashes(),checks:[],cases:[],errors:[],realDataTouched:false,realAccountsUsed:false,externalMessagesSent:false,externalProviderCalled:false,scope:'Fresh global none; actual account quickbar Google; production core/ChatBridge/preload; Google fetch response only is mocked'};
let app,desktop,guest,accountId,conversationId;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(read,label,timeout=15000){let last;for(const end=Date.now()+timeout;Date.now()<end;){try{const value=await read();if(value)return value;}catch(error){last=error;}await delay(40);}throw last||Error(label+' timed out');}
function pass(label){report.checks.push(label);console.log('PASS '+label);}
const state=()=>desktop.evaluate(()=>free.invoke('getState'));
const transport=()=>app.evaluate(()=>globalThis.__quickGoogleTransport);
const configs=()=>app.evaluate(()=>globalThis.__quickGoogleConfigs);
async function requestsFor(rows){const texts=new Set(rows.map(value=>value.text));return(await transport()).filter(value=>texts.has(value.text));}
async function probe(){const disk=new Store(stateFile);try{return{global:disk.state.settings.translation,account:disk.state.accounts.find(value=>value.id===accountId).translation,override:disk.state.accounts.find(value=>value.id===accountId).chatSettings[conversationId],effective:disk.effectiveTranslation(accountId,conversationId),service:disk.translationService(accountId,conversationId)};}finally{await disk.closeNavigation();}}
async function select(id,value){await desktop.locator('#'+id).selectOption(value);await desktop.locator('#'+id).blur();}
async function append(texts){return guest.evaluate(texts=>texts.map(text=>({text,id:fixture.append(text,{remoteUser:'90001',remoteServer:'g.us',timestamp:Math.floor(Date.now()/1000)+1})})),texts);}
async function rowResults(rows){return guest.evaluate(rows=>rows.map(({id,text})=>{const row=document.querySelector('[data-id="'+id+'"]');return{id,text,translation:row?.querySelector('.hg-translate-res')?.textContent||'',buttons:row?.querySelectorAll('[data-free-translation] button').length||0};}),rows);}
async function waitConfig(predicate,label){return until(async()=>{const latest=(await configs()).at(-1);return latest&&predicate(latest)?latest:null;},label);}
async function restore(){await desktop.locator('#conversation-reset').click();await until(async()=>!(await state()).accounts.find(value=>value.id===accountId).chatSettings[conversationId],'conversation override removed');await waitConfig(value=>value.serviceProvider==='google'&&value.translation.group===true&&value.translation.incoming===true,'restored Google guest config');}
function environment(){const env={};for(const key of ['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','PROGRAMDATA','COMSPEC','PATHEXT','PROCESSOR_ARCHITECTURE','PROCESSOR_IDENTIFIER','NUMBER_OF_PROCESSORS','OS','USERNAME','USERDOMAIN','HOMEDRIVE','HOMEPATH'])if(process.env[key]!==undefined)env[key]=process.env[key];const windows=env.SystemRoot||env.WINDIR||'C:/Windows';env.PATH=[path.join(windows,'System32'),windows].join(path.delimiter);env.FREE_REBUILD_DATA_DIR=profile;return env;}
(async()=>{
  try{
    fs.mkdirSync(profile,{recursive:true});
    const seed=new Store(stateFile);
    // Avoid notification/sound side effects. No translation setting is saved.
    seed.saveSettings({messageSound:false,messageNotice:'off',clientCloseType:2});
    assert.deepEqual(seed.state.settings.translation,{provider:'none',endpoint:'',model:'',prompt:''});
    await seed.closeNavigation();
    app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env:environment(),args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND'],timeout:30000});
    report.identity=await app.evaluate(({app})=>({pid:process.pid,profile:process.env.FREE_REBUILD_DATA_DIR,userData:app.getPath('userData')}));
    assert.equal(report.identity.profile,profile);assert.equal(path.resolve(report.identity.userData),path.join(profile,'browser'));
    await app.evaluate(({app,session},{html})=>{
      globalThis.__quickGoogleTransport=[];globalThis.__quickGoogleConfigs=[];globalThis.__quickGoogleBlocked=[];
      globalThis.fetch=async(input,options)=>{
        const url=new URL(String(input));
        if(url.origin!=='https://translate.googleapis.com'||url.pathname!=='/translate_a/single')throw Error('Unexpected network fetch blocked by quick Google fixture');
        if(options?.method&&options.method!=='GET')throw Error('Unexpected Google transport method');
        const text=url.searchParams.get('q');
        if(!text?.startsWith('Public quick Google '))throw Error('Only authored public test messages may reach the fixture transport');
        const response='公开模拟译文：'+text;
        globalThis.__quickGoogleTransport.push({text,sl:url.searchParams.get('sl'),tl:url.searchParams.get('tl'),response});
        return new Response(JSON.stringify([[[response,text,null,null]],null,'en']),{headers:{'content-type':'application/json'}});
      };
      const install=ses=>{
        ses.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(details,callback)=>{
          const url=new URL(details.url),allowed=url.origin==='https://web.whatsapp.com'&&['/quick-google-fixture','/favicon.ico'].includes(url.pathname);
          if(!allowed)globalThis.__quickGoogleBlocked.push({origin:url.origin,path:url.pathname});
          callback({cancel:!allowed});
        });
        ses.protocol.handle('https',request=>{const url=new URL(request.url);if(url.origin==='https://web.whatsapp.com'&&url.pathname==='/quick-google-fixture')return new Response(html,{headers:{'content-type':'text/html;charset=utf-8'}});return new Response(null,{status:204});});
      };
      install(session.defaultSession);app.on('session-created',install);
      app.on('web-contents-created',(_event,contents)=>{
        const send=contents.send;
        contents.send=function(channel,payload,...rest){if(channel==='free:chat:config')globalThis.__quickGoogleConfigs.push({serviceReady:payload.serviceReady,serviceProvider:payload.serviceProvider,translation:payload.translation,conversationKey:payload.conversationKey});return send.call(this,channel,payload,...rest);};
      });
    },{html:fs.readFileSync(path.join(__dirname,'fixtures/wa-current.html'),'utf8').replace("identity();fixture.append('Current structure history',{timestamp:midnight-1});fixture.append('Own history',{own:true,timestamp:midnight-1});","identity('90001','g.us');")});
    desktop=await app.firstWindow();desktop.on('pageerror',error=>report.errors.push('host: '+error.message));
    await desktop.getByTestId('platform-demo').waitFor();
    assert.equal((await state()).settings.translation.provider,'none');assert.equal((await state()).accounts.length,0);
    const pages=new Set(app.context().pages());
    await desktop.evaluate(()=>free.invoke('saveAccount',{platform:'whatsapp',url:'https://web.whatsapp.com/quick-google-fixture',name:'Public quick Google group',translation:{incoming:false,outgoing:false,group:false,provider:'default'}}));
    accountId=(await state()).selectedId;
    await desktop.getByTestId('nav-workspace').click();
    guest=await until(()=>app.context().pages().find(page=>!pages.has(page)&&page!==desktop&&!page.isClosed()),'authored WA guest');
    guest.on('pageerror',error=>report.errors.push('guest: '+error.message));
    await guest.waitForFunction(()=>!!window.fixture);
    const context=await until(()=>desktop.evaluate(()=>currentView.conversationId&&currentView.conversationType==='group'?{id:currentView.conversationId,key:currentView.conversationKey}:null),'native group context');
    conversationId=context.id;report.conversation=context;
    if(await desktop.locator('#toggle-translation-quickbar').getAttribute('aria-expanded')!=='true')await desktop.locator('#toggle-translation-quickbar').click();
    await select('translation-scope','account');await select('quick-provider','google');
    await until(async()=>(await state()).accounts.find(value=>value.id===accountId).translation.provider==='google','quickbar Google persisted');
    await desktop.getByTestId('auto-translation-toggle').check();
    await until(async()=>(await state()).accounts.find(value=>value.id===accountId).translation.incoming===true,'quickbar incoming persisted');
    await desktop.getByTestId('quick-group').click();await desktop.locator('#confirm-accept').click();
    await until(async()=>(await state()).accounts.find(value=>value.id===accountId).translation.group===true,'quickbar group persisted');
    const ready=await waitConfig(value=>value.serviceProvider==='google'&&value.serviceReady&&value.translation.incoming&&value.translation.group,'production ChatBridge Google group config');
    report.initial={...(await probe()),guestConfig:ready};
    assert.equal(report.initial.global.provider,'none');assert.equal(report.initial.account.provider,'google');assert.equal(report.initial.effective.provider,'google');assert.equal(report.initial.service.provider,'google');assert.equal(report.initial.override,undefined);
    pass('Actual account quickbar persists Google/incoming/group while the global service remains none');
    const rows=await append(['Public quick Google first ordinary English message','Public quick Google second ordinary English message','Public quick Google third ordinary English message']);
    const results=await until(async()=>{const values=await rowResults(rows);return values.every(value=>value.translation==='公开模拟译文：'+value.text)?values:null;},'all three production preload translations');
    const initialRequests=await requestsFor(rows);assert.equal(initialRequests.length,3);for(const row of rows)assert.equal(initialRequests.filter(value=>value.text===row.text).length,1);report.cases.push({name:'account-google-global-none',rows:results,requests:initialRequests,core:await probe(),config:ready});
    await guest.screenshot({path:path.join(output,'three-messages-translated.png')});await desktop.screenshot({path:path.join(output,'quickbar-account-google-global-none.png')});
    pass('Three ordinary English group messages pass core → ChatBridge → Google fetch → preload → displayed translations');
    await select('translation-scope','conversation');await select('quick-provider','default');
    await until(async()=>(await state()).accounts.find(value=>value.id===accountId).chatSettings[conversationId]?.translation.provider==='default','conversation default override persisted');
    const defaultConfig=await waitConfig(value=>value.serviceProvider==='none'&&value.translation.provider==='default','conversation default resolves global none');
    const defaultRows=await append(['Public quick Google explicit conversation default stays local']);
    await delay(1200);const defaultResult=await rowResults(defaultRows),defaultProbe=await probe();
    const defaultRequests=await requestsFor(defaultRows);assert.equal(defaultProbe.account.provider,'google');assert.equal(defaultProbe.effective.provider,'default');assert.equal(defaultProbe.service.provider,'none');assert.deepEqual(defaultRequests,[]);assert.equal(defaultResult[0].translation,'');
    report.cases.push({name:'conversation-default-overrides-account-google',core:defaultProbe,config:defaultConfig,rows:defaultResult,requests:defaultRequests});
    pass('Explicit conversation default follows global none and does not inherit account Google');
    await restore();
    await desktop.getByTestId('quick-group').uncheck();
    await until(async()=>(await state()).accounts.find(value=>value.id===accountId).chatSettings[conversationId]?.translation.group===false,'conversation group false persisted');
    const groupConfig=await waitConfig(value=>value.serviceProvider==='google'&&value.translation.group===false,'conversation group off reaches preload');
    const groupRows=await append(['Public quick Google explicit conversation group false stays local']);
    await delay(1200);const groupResult=await rowResults(groupRows),groupProbe=await probe();
    const groupRequests=await requestsFor(groupRows);assert.equal(groupProbe.account.group,true);assert.equal(groupProbe.effective.group,false);assert.equal(groupProbe.service.provider,'google');assert.deepEqual(groupRequests,[]);assert.equal(groupResult[0].translation,'');
    report.cases.push({name:'conversation-group-false-overrides-account-group-true',core:groupProbe,config:groupConfig,rows:groupResult,requests:groupRequests});
    pass('Explicit conversation group false blocks group translation despite the account Google/group-on values');
    await restore();
    const restoredRows=await append(['Public quick Google restored account inheritance works']);
    const restoredResult=await until(async()=>{const values=await rowResults(restoredRows);return values[0].translation==='公开模拟译文：'+values[0].text?values:null;},'restored inherited group translation');
    const restoredRequests=await requestsFor(restoredRows);assert.equal(restoredRequests.length,1);report.cases.push({name:'override-reset-restores-account-google',core:await probe(),rows:restoredResult,requests:restoredRequests});
    assert.equal((await state()).settings.translation.provider,'none');
    assert.deepEqual(await guest.evaluate(()=>fixture.sent),[]);assert.deepEqual(report.errors,[]);
    pass('Removing the conversation override restores account Google; no global translation settings save or message send');
    report.passed=true;
  }catch(error){report.error=error.stack;console.error(error);process.exitCode=1;if(desktop&&!desktop.isClosed())report.failureHost=await desktop.evaluate(()=>({view:currentView,toast:document.querySelector('#toast')?.textContent}));if(guest&&!guest.isClosed())report.failureRows=await guest.locator('#messages').innerText();}
  finally{
    if(app){try{report.transport=await transport();report.guestConfigs=await configs();report.blockedNetwork=await app.evaluate(()=>globalThis.__quickGoogleBlocked);await app.close();report.closedNormally=true;}catch(error){report.closeError=error.stack;report.passed=false;process.exitCode=1;}}
    report.sourcesAfter=hashes();report.sourcesUnchanged=JSON.stringify(report.sourcesBefore)===JSON.stringify(report.sourcesAfter);if(!report.sourcesUnchanged){report.passed=false;process.exitCode=1;}
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,output,error:report.error,sourcesUnchanged:report.sourcesUnchanged}));
  }
})();
