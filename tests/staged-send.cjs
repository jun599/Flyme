'use strict';
// Full production main/Bridge/renderer/preload with an isolated demo profile and
// a local OpenAI-format service. Nothing is sent to a real platform or provider.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{Store}=require('../src/core.cjs');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/staged-send');fs.mkdirSync(base,{recursive:true});const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),checks=[],errors=[],requests=[];
const sourceFiles=['src/main.cjs','src/chat-bridge.cjs','src/chat-preload.cjs','src/renderer/app.js'];const hashes=()=>Object.fromEntries(sourceFiles.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')])),sourceBefore=hashes();
let app,page,guest,server,accountId,latestStageId,error='',passed=false;const delay=ms=>new Promise(r=>setTimeout(r,ms));async function until(fn,timeout=18000){let last;const end=Date.now()+timeout;while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(e){last=e;}await delay(30);}throw last||Error('staged-send wait timed out');}
const state=()=>page.evaluate(()=>free.invoke('getState'));
const events=()=>page.evaluate(()=>window.stagedSendEvents);
const mine=()=>guest.locator('.message.mine').count();
function pass(label){checks.push(label);console.log('PASS '+label);}
async function noModal(){assert.equal(await page.locator('#modal').evaluate(element=>element.open),false);}
async function ready(source,offset=0){const event=await until(async()=>(await events()).slice(offset).find(value=>value.original===source&&value.stage==='ready'));await until(()=>guest.locator('#message').inputValue().then(value=>value===event.text));await noModal();latestStageId=event.requestId;return event;}
async function stage(source,native='Public native baseline'){
  await guest.locator('#message').fill(native);await guest.getByRole('textbox',{name:'原文辅助输入',exact:true}).fill(source);const before=(await events()).length;
  await guest.getByRole('textbox',{name:'原文辅助输入',exact:true}).press('Enter');return ready(source,before);
}
async function cancelByEditing(source,native){
  const before=(await events()).length,id=latestStageId;await guest.getByRole('textbox',{name:'原文辅助输入',exact:true}).fill(source);await until(async()=>(await events()).slice(before).some(value=>value.stage==='cancelled'&&value.requestId===id));
  if(native!==undefined)assert.equal(await guest.locator('#message').inputValue(),native);
}
(async()=>{
  server=http.createServer((req,res)=>{let raw='';req.on('data',chunk=>raw+=chunk);req.on('end',()=>{
    const body=JSON.parse(raw),text=body.messages.at(-1).content,attempt=requests.filter(value=>value.text===text).length+1;
    const record={text,attempt,path:req.url,reply:text==='公开汉字拦截'?'译文仍然含汉字':'Public translation '+(requests.length+1)};requests.push(record);
    res.setHeader('Content-Type','application/json');if(text==='公开失败重试'&&attempt===1){record.failed=true;res.writeHead(503);res.end(JSON.stringify({error:{message:'public fixture service unavailable'}}));return;}
    res.end(JSON.stringify({choices:[{message:{content:record.reply}}]}));
  });});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const store=new Store(path.join(profile,'state.json'));store.saveAccount({platform:'demo',name:'Public two-step fixture',translation:{incoming:false,outgoing:true,to:'zh',outgoingTo:'en',prohibitChinese:true}});accountId=store.state.selectedId;
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env});page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));
  await page.evaluate(()=>{window.stagedSendEvents=[];free.onChat(value=>window.stagedSendEvents.push(value));});await page.getByTestId('nav-workspace').click();
  guest=await until(()=>app.context().pages().find(value=>value!==page&&value.url().includes('/demo.html')));guest.on('pageerror',e=>errors.push(e.message));await guest.locator('#message').waitFor();
  await page.evaluate(endpoint=>free.invoke('saveSettings',{doubleInput:true,confirmSend:false,historyTranslation:false,messageSound:false,messageNotice:'off',translation:{provider:'openai',endpoint,model:'public-fixture-model',apiKey:'public-fixture-key'}}),'http://127.0.0.1:'+server.address().port+'/v1');
  const auxiliary=guest.getByRole('textbox',{name:'原文辅助输入',exact:true});await until(()=>auxiliary.isEnabled());await until(()=>page.evaluate(()=>currentView.chatStatus?.conversationType==='private'&&currentView.chatStatus?.canCompose));
  const initialMine=await mine();await auxiliary.fill('公开双输入测试一');await auxiliary.focus();const initialEvents=(await events()).length;
  await guest.keyboard.down('Enter');const first=await ready('公开双输入测试一',initialEvents);assert.equal(first.inputMode,'auxiliary');assert.equal(first.automatic,false);assert.equal(await mine(),initialMine);
  await guest.keyboard.down('Enter');await delay(150);assert.equal(await mine(),initialMine);assert.equal(requests.filter(value=>value.text==='公开双输入测试一').length,1);await guest.keyboard.up('Enter');
  assert.equal(await auxiliary.inputValue(),'公开双输入测试一');await noModal();pass('first-enter-stages-without-send-or-modal-and-holding-enter-does-not-count-as-step-two');
  await auxiliary.press('Enter');await auxiliary.press('Enter');await until(async()=>(await mine())===initialMine+1);assert.equal((await guest.locator('.message.mine').allTextContents()).at(-1),first.text);assert.equal((await auxiliary.inputValue()).trim(),'');assert.equal(requests.filter(value=>value.text==='公开双输入测试一').length,1);await noModal();pass('second-distinct-enter-submits-once-and-success-clears-auxiliary');
  const editBefore=await mine();const edited=await stage('公开编辑复位','Public native before stage');assert.equal(await auxiliary.inputValue(),'公开编辑复位');await cancelByEditing('新的公开原文','Public native before stage');assert.equal(await mine(),editBefore);assert.equal(await auxiliary.inputValue(),'新的公开原文');const next=await stage('新的公开原文','Public new native baseline');assert.notEqual(next.requestId,edited.requestId);assert.equal(await mine(),editBefore);pass('editing-source-invalidates-stage-restores-owned-native-and-next-enter-translates-anew');
  await guest.locator('#message').fill('Public newer native draft to preserve');await until(async()=>(await events()).some(value=>value.requestId===next.requestId&&value.stage==='cancelled'));assert.equal(await guest.locator('#message').inputValue(),'Public newer native draft to preserve');assert.equal(await auxiliary.inputValue(),'新的公开原文');assert.equal(await mine(),editBefore);pass('native-user-edit-is-preserved-when-staged-request-is-cancelled');
  await guest.locator('#message').fill('Public failure baseline');await auxiliary.fill('公开失败重试');const failureEvents=(await events()).length;await auxiliary.press('Enter');await until(async()=>(await events()).slice(failureEvents).some(value=>value.original==='公开失败重试'&&value.stage==='error'));await until(()=>page.evaluate(()=>currentView.chatStatus?.reason.includes('翻译未完成')));assert.equal(await guest.locator('#message').inputValue(),'Public failure baseline');assert.equal(await auxiliary.inputValue(),'公开失败重试');assert.equal(await mine(),editBefore);await noModal();
  const retryEvents=(await events()).length;await auxiliary.press('Enter');const retried=await ready('公开失败重试',retryEvents);assert.equal(requests.filter(value=>value.text==='公开失败重试').length,2);await auxiliary.press('Enter');await until(async()=>(await mine())===editBefore+1);assert.equal((await guest.locator('.message.mine').allTextContents()).at(-1),retried.text);pass('translation-error-preserves-both-drafts-and-original-enter-recovers-without-auto-send');
  const hanBefore=await mine();await stage('公开汉字拦截','Public Han baseline');assert.equal(await guest.locator('#message').inputValue(),'译文仍然含汉字');await auxiliary.press('Enter');await until(()=>page.evaluate(()=>currentView.chatStatus?.reason.includes('汉字')));assert.equal(await mine(),hanBefore);assert.equal(await auxiliary.inputValue(),'公开汉字拦截');await noModal();await cancelByEditing('','Public Han baseline');pass('han-guard-blocks-second-step-without-submission-and-owned-stage-can-be-cancelled');
  assert.deepEqual(errors,[]);assert.deepEqual(hashes(),sourceBefore);assert.equal((await state()).selectedId,accountId);passed=true;
})().catch(e=>{error=e.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app)await app.close().catch(()=>{});if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,sourceBefore,sourceAfter:hashes(),requests,profile,realDataTouched:false,originalExecuted:false,realMessageSent:false,externalApiCalled:false},null,2));console.log(JSON.stringify({passed,checks,output}));
});
