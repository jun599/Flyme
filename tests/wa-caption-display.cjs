'use strict';
// Real CSS/DOM regression for WA's tokenized media-caption test IDs. Public
// authored native metadata only: no real profile, remote service or send.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/caption-display-fix-20261108');fs.mkdirSync(base,{recursive:true});
const run=fs.mkdtempSync(path.join(base,'window-')),profile=path.join(run,'profile'),runtime=path.join(run,'runtime'),entry=path.join(runtime,'resources/app');
fs.mkdirSync(profile);const source=path.join(root,'src/chat-preload.cjs'),code=fs.readFileSync(source,'utf8'),hash=value=>crypto.createHash('sha256').update(value).digest('hex'),before=hash(code);
const selector=code.match(/context: '([^']+)'/)[1],checks=[],errors=[],observations=[];let app,identity,electronExitCode=null,phase='launch';
function linkRuntime(from,to){fs.mkdirSync(to,{recursive:true});for(const item of fs.readdirSync(from,{withFileTypes:true})){if(from===path.join(root,'runtime/resources')&&item.name==='app')continue;const a=path.join(from,item.name),b=path.join(to,item.name);item.isDirectory()?linkRuntime(a,b):fs.linkSync(a,b);}}
linkRuntime(path.join(root,'runtime'),runtime);fs.mkdirSync(entry,{recursive:true});
fs.writeFileSync(path.join(entry,'package.json'),JSON.stringify({name:'isolated-wa-caption-display',version:'1.0.0',main:'index.cjs'}));
fs.writeFileSync(path.join(entry,'index.cjs'),`'use strict';const fs=require('node:fs'),assert=require('node:assert/strict'),{app}=require('electron');assert.equal(app.isReady(),false);assert.equal(app.getAppPath(),${JSON.stringify(entry)});assert.equal(process.env.FREE_REBUILD_DATA_DIR,${JSON.stringify(profile)});global.captionBlocked=[];app.on('web-contents-created',(_event,w)=>w.session.webRequest.onBeforeRequest((request,callback)=>{const allowed=/^(file|data|about):/.test(request.url);if(!allowed)global.captionBlocked.push(new URL(request.url).protocol);callback({cancel:!allowed});}));require(${JSON.stringify(path.join(__dirname,'fixtures/chat-main.cjs'))});fs.writeFileSync(${JSON.stringify(path.join(profile,'controlled-chat-preload.cjs'))},fs.readFileSync(${JSON.stringify(source)}));`);
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label,ms=6000){const deadline=Date.now()+ms;let last;while(Date.now()<deadline){try{const value=await fn();if(value)return value;}catch(error){last=error;}await pause(30);}throw new Error(label+(last?': '+last.message:''));}
const events=(id,channel)=>app.evaluate((_e,{id,channel})=>global.chatFixture.events.filter(value=>value.guest===id&&value.channel===channel).map(value=>value.payload),{id,channel});
const requests=(id,text)=>app.evaluate((_e,{id,text})=>global.chatFixture.translations.filter(value=>value.guest===id&&value.text===text),{id,text});
async function open(platform,group){const[page,id]=await Promise.all([app.waitForEvent('window'),app.evaluate(()=>global.chatFixture.open('whatsapp-modern'))]);page.on('pageerror',error=>errors.push(error.message));await page.waitForFunction(()=>!!window.fixture);await until(async()=>(await events(id,'ready')).length,'guest ready');
  const user=group?'120363400000001':'90001',server=group?'g.us':'lid';await page.evaluate(({user,server})=>{fixture.clear();fixture.identity(user,server);},{user,server});
  const config={platform,translation:{incoming:true,outgoing:true,from:'auto',to:'zh',outgoingTo:'en',group,fontSize:16,fontColor:'#218b80'},settings:{historyTranslation:true,confirmSend:true,doubleInput:false,removeEndpoint:false},serviceProvider:'google',serviceReady:true,configRevision:1};
  await app.evaluate((_e,{id,config})=>global.chatFixture.config(id,config),{id,config});await until(async()=>(await events(id,'status')).some(value=>value.canRead&&value.conversationId===user+'@'+server),'selected native context');return{page,id,platform,group,user,server};
}
async function append(g,shape,self,text){return g.page.evaluate(({shape,self,text,user,server,selector})=>{
  const id=fixture.append(text,{own:self,remoteUser:user,remoteServer:server,serialized:true}),row=[...document.querySelectorAll('#messages [data-id]')].find(value=>value.dataset.id===id),body=row.querySelector('[data-testid="selectable-text"]');
  body.className='xnpuxes selectable-text copyable-text';body.dataset.testid=shape==='text'||shape==='legacy'?'selectable-text':shape.replace('-select-all','')+'-caption'+(shape.endsWith('-select-all')?' select-all':'')+' selectable-text';
  if(shape==='legacy')row.className=self?'message-out':'message-in';
  let fiber=row.__reactFiber$fixture;while(fiber.return)fiber=fiber.return;fiber.memoizedProps.msg.type=shape.startsWith('video')?'video':shape.startsWith('album')?'album':shape==='text'||shape==='legacy'?'chat':'image';
  if(!['text','legacy'].includes(shape)){const image=document.createElement('img');image.src='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ioAAAAASUVORK5CYII=';image.width=80;image.height=30;row.insertBefore(image,body);}
  return{id,text,shape,self,testid:body.dataset.testid,legacy:!!body.closest('.message-in,.message-out'),productionSelectorMatches:body.matches(selector),tokenSelectorMatches:body.matches('[data-testid~="selectable-text"]')};
},{shape,self,text,user:g.user,server:g.server,selector});}
const inspect=(g,id)=>g.page.evaluate(id=>{const row=[...document.querySelectorAll('#messages [data-id]')].find(value=>value.dataset.id===id);return{nodes:row?.querySelectorAll('[data-free-translation]').length||0,result:row?.querySelector('.hg-translate-res')?.textContent||'',separators:row?.querySelectorAll('[data-free-translation] [style*="border-top"]').length||0,nativeSends:fixture.sent.length};},id);
async function translated(g,m){await until(async()=>(await inspect(g,m.id)).result==='译文：'+m.text,phase+' missing display: '+m.testid);const value=await inspect(g,m.id);assert.equal(value.nodes,1,'one translated area per native message');assert.equal(value.separators,2,'one dashed separator with two edges');assert.equal(value.nativeSends,0);assert.equal((await requests(g.id,m.text)).length,1,'one service invocation for the complete caption');return value;}
async function matrix(g){for(const self of [false,true])for(const shape of ['text','legacy','image','video','album','image-select-all']){phase=[g.platform,g.group?'group':'private',self?'self':'incoming',shape].join('/');const text=shape==='image'&&self?'good':'Public '+phase,m=await append(g,shape,self,text);observations.push({phase,...m});if(shape!=='legacy')assert.equal(m.legacy,false);await translated(g,m);checks.push(phase);}
  const last=observations.at(-1),prior=await requests(g.id,last.text);await g.page.evaluate(()=>document.body.classList.toggle('fixture-caption-rescan'));await pause(180);await translated(g,last);assert.equal((await requests(g.id,last.text)).length,prior.length);checks.push(g.platform+'/'+(g.group?'group':'private')+'/rescan-stable');
  phase=g.platform+'/'+(g.group?'group':'private')+'/remounted-caption';await g.page.evaluate(id=>{const row=[...document.querySelectorAll('#messages [data-id]')].find(value=>value.dataset.id===id),copy=row.cloneNode(true),wrapper=document.createElement('div');copy.querySelectorAll('[data-free-translation]').forEach(value=>value.remove());for(const key of Object.getOwnPropertyNames(row).filter(key=>key.startsWith('__reactFiber$')))Object.defineProperty(copy,key,Object.getOwnPropertyDescriptor(row,key));wrapper.append(copy);row.parentElement.replaceWith(wrapper);},last.id);await translated(g,last);checks.push(phase);
  phase=g.platform+'/'+(g.group?'group':'private')+'/caption-edited-while-loading';await app.evaluate(()=>global.chatFixture.delay(450));const held=await append(g,'image',true,'Public held '+phase);await until(async()=>(await requests(g.id,held.text)).length===1,'held caption request');const fresh={...held,text:'Public changed '+phase};await g.page.evaluate(({id,text})=>{const row=[...document.querySelectorAll('#messages [data-id]')].find(value=>value.dataset.id===id);row.querySelector('[data-testid~="selectable-text"]').textContent=text;},{id:held.id,text:fresh.text});await app.evaluate(()=>global.chatFixture.delay(0));await translated(g,fresh);await pause(500);await translated(g,fresh);assert.equal((await requests(g.id,held.text)).length,1);checks.push(phase);
}
(async()=>{
  let passed=false,error='',blocked=[];
  try{
    const env={...process.env,FREE_CHAT_TEST_PROFILE:profile,FREE_REBUILD_DATA_DIR:profile};
    delete env.ELECTRON_RUN_AS_NODE;delete env.NODE_PATH;delete env.NODE_OPTIONS;
    app=await pw._electron.launch({executablePath:path.join(runtime,'electron.exe'),cwd:run,env,timeout:25000});
    await app.firstWindow();identity=await app.evaluate(({app})=>({appPath:app.getAppPath(),profile:app.getPath('userData'),session:app.getPath('sessionData')}));
    assert.equal(identity.appPath,entry);assert.equal(identity.profile,profile);assert.equal(identity.session,profile);
    for(const platform of ['whatsapp','whatsapp-pure'])for(const group of [false,true])await matrix(await open(platform,group));
    assert.equal(errors.length,0);passed=true;
  }catch(reason){error=reason.stack;console.error(error);}
  finally{
    if(app){blocked=await app.evaluate(()=>global.captionBlocked).catch(()=>['inventory-failed']);const child=app.process();await app.close();electronExitCode=child.exitCode;}
    const after=hash(fs.readFileSync(source));passed=passed&&before===after&&blocked.length===0&&electronExitCode===0;
    const result={at:new Date().toISOString(),passed,phase,checks,observations,error,errors,blockedNetwork:blocked,identity,sourceBefore:before,sourceAfter:after,electronExitCode,scope:'Production sandboxed guest preload and real ChatBridge using authored public media DOM/native metadata and an in-process mock translator; no real server or original Free execution',realAccountRead:false,externalMessages:false,clipboardRead:false,profile};
    fs.writeFileSync(path.join(run,'results.json'),JSON.stringify(result,null,2)+'\n');
    console.log(JSON.stringify({passed,checks:checks.length,report:path.join(run,'results.json'),phase,electronExitCode}));if(!passed)process.exitCode=1;
  }
})();
