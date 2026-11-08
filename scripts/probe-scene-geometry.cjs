'use strict';
// Isolated authored fixture only. No real profile, network service or messages.
const fs=require('node:fs'),path=require('node:path');
const pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const root=path.resolve(__dirname,'..'),output=path.join(root,'output/scene-geometry');fs.mkdirSync(output,{recursive:true});
const directory=fs.mkdtempSync(path.join(output,'run-')),runtime=path.join(directory,'runtime'),profile=path.join(directory,'profile');fs.mkdirSync(profile);
function link(from,to){fs.mkdirSync(to,{recursive:true});for(const entry of fs.readdirSync(from,{withFileTypes:true})){if(from===path.join(root,'runtime/resources')&&entry.name==='app')continue;const source=path.join(from,entry.name),dest=path.join(to,entry.name);if(entry.isDirectory())link(source,dest);else fs.linkSync(source,dest);}}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));let app;
(async()=>{
  link(path.join(root,'runtime'),runtime);fs.mkdirSync(path.join(runtime,'resources/app'));fs.writeFileSync(path.join(runtime,'resources/app/package.json'),JSON.stringify({name:'scene-fixture',main:'index.cjs'}));fs.writeFileSync(path.join(runtime,'resources/app/index.cjs'),'require('+JSON.stringify(path.join(root,'tests/fixtures/chat-main.cjs'))+');');
  const env={...process.env,FREE_CHAT_TEST_PROFILE:profile};delete env.ELECTRON_RUN_AS_NODE;app=await pw._electron.launch({executablePath:path.join(runtime,'electron.exe'),env});
  const first=await app.firstWindow(),id=await app.evaluate(()=>global.chatFixture.open('demo'));let page;for(let i=0;i<200&&!page;i++){page=app.windows().find(page=>page!==first&&page.url().includes('platform=demo'));if(!page)await delay(30);}
  await page.waitForFunction(()=>!!window.fixture);
  const config={platform:'demo',translation:{incoming:true,outgoing:true,from:'en',to:'zh',outgoingTo:'en',group:false,fontSize:14,fontColor:'#218b80'},settings:{historyTranslation:true,doubleInput:false},serviceReady:true,serviceProvider:'openai',configRevision:1};
  await app.evaluate((_e,{id,config})=>global.chatFixture.config(id,config),{id,config});const bar=page.locator('[data-free-scene-bar]');await bar.waitFor();
  const geometry=()=>bar.evaluate(bar=>({rect:{left:bar.getBoundingClientRect().left,top:bar.getBoundingClientRect().top,right:bar.getBoundingClientRect().right,bottom:bar.getBoundingClientRect().bottom,width:bar.getBoundingClientRect().width,height:bar.getBoundingClientRect().height},style:{left:bar.style.left,bottom:bar.style.bottom},viewport:{width:innerWidth,height:innerHeight},computed:{left:getComputedStyle(bar).left,bottom:getComputedStyle(bar).bottom,display:getComputedStyle(bar).display}}));
  const before=await geometry();await bar.hover();await delay(400);const hover=await geometry();const bounds=await bar.boundingBox();await page.mouse.move(bounds.x+12,bounds.y+14);await page.mouse.down();await page.mouse.move(bounds.x+52,bounds.y-6,{steps:5});await page.mouse.up();await delay(5500);const after=await geometry();const saved=await app.evaluate((_e,id)=>global.chatFixture.scenePositions.filter(value=>value.guest===id).at(-1),id);
  await app.evaluate((_e,{id,config})=>global.chatFixture.config(id,config),{id,config:{...config,configRevision:2,settings:{...config.settings,scenePosition:saved?.position}}});await delay(200);const restored=await geometry();
  const report={before,hover,after,saved,restored};fs.writeFileSync(path.join(directory,'geometry.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({directory,...report}));
  try{await page.screenshot({path:path.join(directory,'geometry.png'),timeout:5000});}catch(error){console.error('Optional geometry screenshot: '+error.message.split('\n')[0]);}
})().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(async()=>{if(app)await app.close();if(path.dirname(runtime)!==directory||!directory.startsWith(output+path.sep))throw Error('unexpected runtime cleanup');fs.rmSync(runtime,{recursive:true,force:true});});
