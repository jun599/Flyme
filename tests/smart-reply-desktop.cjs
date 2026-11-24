'use strict';
// Production main/ChatBridge/preload, public demo messages, and loopback SSE.
// No alternate IPC handlers, real account profiles, clipboard, or external APIs.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {spawn}=require('node:child_process'),{createHash}=require('node:crypto');
let playwright;try{playwright=require('playwright');}catch{playwright=require(process.env.FREE_PLAYWRIGHT_PATH||'C:\\Users\\Administrator\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\node\\node_modules\\playwright');}
const root=path.resolve(__dirname,'..'),outputRoot=path.join(root,'output','smart-reply-20261115','desktop');
fs.mkdirSync(outputRoot,{recursive:true});const output=fs.mkdtempSync(path.join(outputRoot,'desktop-')),profile=path.join(output,'profile');fs.mkdirSync(profile);
const sources=['src/main.cjs','src/core.cjs','src/preload.cjs','src/chat-bridge.cjs','src/chat-preload.cjs','src/smart-reply.cjs','src/openai-client.cjs','src/service-response.cjs','src/demo.html','src/renderer/app.js','src/renderer/index.html'];
const hashes=()=>Object.fromEntries(sources.map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const before=hashes(),checks=[],failures=[],pageErrors=[],requests=[],network=[],processEvents=[];
let server,endpoint,browser,appProcess,page,chat,accountId,mode={kind:'success'},phase='startup',startupLog='',caseSequence=0,normalExit=false;
const privateError='sk-public-fixture-error-do-not-display private-provider-body';
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(read,timeout=15000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{const result=await read();if(result)return result;}catch(error){last=error;}await wait(70);}throw last||Error('等待超时：'+phase);}
function pass(id,detail){checks.push({id,detail});console.log('PASS '+id+' '+detail);}
async function state(){return page.evaluate(()=>window.free.invoke('getState'));}
async function startServer(){
  server=http.createServer((req,res)=>{
    let raw='';req.on('data',chunk=>raw+=chunk);req.on('end',()=>{
      let body;try{body=JSON.parse(raw);}catch{res.writeHead(400);res.end('{}');return;}
      const instruction=body.messages?.find(message=>message.role==='system')?.content||'',text=body.messages?.at(-1)?.content;
      if(instruction.startsWith('Translate ')){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message:{content:'T:'+text}}]}));return;}
      const probe=mode,request={text,bodyLength:raw.length,stream:body.stream,model:body.model,myLanguage:instruction.startsWith('Draft one concise reply in zh.'),authorized:req.headers.authorization==='Bearer public-local-fixture-key',aborted:false};requests.push(request);probe.received=true;probe.request=request;
      res.on('close',()=>{request.aborted=!res.writableEnded;});
      const respond=()=>{
        if(res.destroyed)return;
        if(probe.kind==='http'){res.writeHead(probe.status,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:privateError}}));return;}
        res.writeHead(200,{'Content-Type':probe.kind==='mime'?'Text/Event-Stream; Charset=UTF-8':'text/event-stream'});
        const choice=probe.kind==='refusal'?{index:0,delta:{refusal:privateError},finish_reason:'stop'}:{index:0,delta:{content:probe.reply||'Public reply: 10:30 https://example.test/a'},finish_reason:'stop'};
        res.end('data: '+JSON.stringify({choices:[choice]})+'\n\ndata: [DONE]\n\n');
      };
      if(probe.kind==='hold')probe.release=respond;else respond();
    });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));endpoint='http://127.0.0.1:'+server.address().port;
}
async function boot(){
  const debugPort=await new Promise(resolve=>{const probe=http.createServer();probe.listen(0,'127.0.0.1',()=>{const port=probe.address().port;probe.close(()=>resolve(port));});});
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile,FREE_REBUILD_DEBUG_PORT:String(debugPort)};delete env.ELECTRON_RUN_AS_NODE;delete env.FREE_REBUILD_READONLY_INSPECTION;delete env.FREE_REBUILD_METADATA_INSPECTION;
  appProcess=spawn(path.join(root,'runtime','electron.exe'),[],{cwd:root,env,stdio:['ignore','pipe','pipe'],windowsHide:false});
  processEvents.push({event:'spawn',pid:appProcess.pid});appProcess.on('exit',(code,signal)=>processEvents.push({event:'exit',code,signal}));
  appProcess.stderr.on('data',data=>startupLog+=data.toString());appProcess.stdout.on('data',data=>startupLog+=data.toString());
  browser=await until(async()=>{if(appProcess.exitCode!==null)throw Error('应用提前退出：'+startupLog.slice(-1000));try{return await playwright.chromium.connectOverCDP('http://127.0.0.1:'+debugPort,{timeout:700});}catch{return null;}},25000);
  page=await until(()=>browser.contexts().flatMap(context=>context.pages()).find(candidate=>candidate.url().endsWith('/renderer/index.html')));page.setDefaultTimeout(10000);page.on('pageerror',error=>pageErrors.push(error.message));
  for(const context of browser.contexts())context.on('request',request=>{const url=request.url();if(/^https?:/.test(url)&&!url.startsWith(endpoint+'/'))network.push(new URL(url).origin);});
  await page.getByTestId('platform-demo').waitFor();assert.equal(path.resolve((await state()).runtime.dataDir),profile);
  await page.evaluate(endpoint=>window.free.invoke('saveSettings',{messageSound:false,messageNotice:'off',historyTranslation:true,removeEndpoint:false,doubleInput:false,translation:{provider:'openai',endpoint:endpoint+'/v1',model:'public-translation',apiKey:'public-local-fixture-key'},ai:{provider:'openai',endpoint:endpoint+'/v1',model:'public-ai',apiKey:'public-local-fixture-key'}}),endpoint);
  const known=new Set(browser.contexts().flatMap(context=>context.pages()));await page.getByTestId('nav-home').click();await page.getByTestId('platform-demo').getByRole('button').click();await page.getByTestId('account-name').fill('Public smart reply fixture');await page.getByTestId('account-auto-translation').check();await page.getByTestId('account-save').click();
  await until(()=>page.locator('#modal').evaluate(element=>!element.open));accountId=(await state()).selectedId;
  chat=await until(()=>browser.contexts().flatMap(context=>context.pages()).find(candidate=>!known.has(candidate)&&candidate!==page&&!candidate.isClosed()));chat.setDefaultTimeout(15000);chat.on('pageerror',error=>pageErrors.push(error.message));await chat.locator('#message').waitFor();
  await chat.evaluate(()=>{window.publicFixtureSubmits=0;document.querySelector('#composer').addEventListener('submit',()=>window.publicFixtureSubmits++,true);});
}
async function messages(texts,{draft='Existing public draft',double=false}={}){
  const peer='public-smart-'+(++caseSequence);
  await chat.evaluate(peer=>{document.body.dataset.freeConversation=peer;document.body.dataset.freeConversationType='private';document.querySelector('#messages').replaceChildren();},peer);
  await until(()=>page.evaluate(peer=>currentView?.chatStatus?.conversationId===peer,peer));
  await chat.locator('#message').fill(draft);
  await chat.evaluate(({texts,peer})=>{const list=document.querySelector('#messages');for(const[index,text]of texts.entries()){const node=document.createElement('div');node.className='message';node.dataset.id=peer+'-'+index;node.textContent=text;list.append(node);}}, {texts,peer});
  const button=chat.locator('.lw-auto-reply-btn').last();await button.waitFor();await until(async()=>await chat.locator('.lw-auto-reply-btn').count()===texts.length);await until(()=>button.isEnabled());
  if(double)await chat.getByRole('textbox',{name:'原文辅助输入',exact:true}).fill('Existing auxiliary draft');
  return {button,peer,expected:texts};
}
async function clickAndRequest(fixture,probe){mode=probe;const count=requests.length;await fixture.button.click();await until(()=>requests.length===count+1);assert.equal(mode.request.stream,true);assert.equal(mode.request.authorized,true);assert.equal(mode.request.model,'public-ai');assert.equal(mode.request.myLanguage,true);return mode.request;}
async function nativeReply(probe=mode){const reply=probe.reply||'Public reply: 10:30 https://example.test/a';await until(()=>chat.locator('#message').inputValue().then(value=>value===reply));}
async function finished(button){await until(()=>button.isEnabled());}
async function noSend(){assert.equal(await chat.evaluate(()=>window.publicFixtureSubmits),0);assert.equal(await chat.locator('#messages .mine').count(),0);}
async function successful(id,texts,{kind='success',reply}={}){
  phase=id;const fixture=await messages(texts),probe={kind,reply};const request=await clickAndRequest(fixture,probe);await nativeReply(probe);await finished(fixture.button);await noSend();return{fixture,request};
}
async function errorCase(id,probe,pattern){
  phase=id;const fixture=await messages(['Public error context '+id]);await clickAndRequest(fixture,probe);await finished(fixture.button);
  const reason=await until(async()=>{const value=await page.evaluate(()=>currentView?.chatStatus?.reason||'');return pattern.test(value)?value:false;});assert.match(reason,pattern);assert.doesNotMatch(reason,/sk-public|private-provider|public-local-fixture-key/);assert.equal(await chat.locator('#message').inputValue(),'Existing public draft');await noSend();pass(id,'真实气泡按钮经主进程显示安全错误，保留草稿且无自动发送');
}
async function main(){
  await startServer();await boot();
  let value=await successful('single-message',['One public message']);assert.equal(value.request.text,'Y：One public message');pass('single-message','单条真实消息按钮→生产main→SSE→替换草稿，保留回复冒号与URL');
  value=await successful('long-whole-message',['L'.repeat(5000)]);assert.equal(value.request.text,'Y：'+'L'.repeat(5000));pass('long-whole-message','5000字符完整上下文不截断、不因旧2000限制失败');
  const exact=Array.from({length:10},(_,index)=>'Q'+'"'.repeat(index?2996:2997));value=await successful('ten-quotes-exact-30000',exact);assert.equal(value.request.text.length,30000);assert.equal(value.request.bodyLength>30000,true);assert.equal(value.request.text,value.fixture.expected.map(text=>'Y：'+text).join('\n'));pass('ten-quotes-exact-30000','10条引号最终文本精确30000，JSON转义后的HTTP体更大仍正常');
  const oversized=Array.from({length:11},(_,index)=>String(index).padStart(2,'0')+' '+'x'.repeat(3995));value=await successful('whole-message-budget-selection',oversized);assert.equal(value.request.text,value.fixture.expected.slice(-7).map(text=>'Y：'+text).join('\n'));assert.equal(value.request.text.length,28006);pass('whole-message-budget-selection','11条3998字符原文按预算只选最后7条，完整正文与顺序匹配');
  await errorCase('http-401',{kind:'http',status:401},/401.*草稿已保留/);
  await errorCase('http-429',{kind:'http',status:429},/429.*草稿已保留/);
  await errorCase('provider-refusal',{kind:'refusal'},/拒绝.*草稿已保留/);
  await successful('mixed-case-stream-mime',['Case insensitive stream response'],{kind:'mime'});pass('mixed-case-stream-mime','Text/Event-Stream; Charset=UTF-8按SSE解析而非误判JSON');
  phase='draft-change';let fixture=await messages(['Keep the new user draft']),probe={kind:'hold',reply:'Late stale reply'};await clickAndRequest(fixture,probe);await chat.locator('#message').fill('New user draft must survive');probe.release();await finished(fixture.button);assert.equal(await chat.locator('#message').inputValue(),'New user draft must survive');await noSend();pass('draft-change','SSE等待时编辑草稿，迟到结果不得覆盖新草稿');
  phase='retained-result-ui';await until(()=>page.evaluate(text=>smartReplyResult?.text===text&&!smartReplyResult.filled,probe.reply));assert.equal(await page.locator('#modal').evaluate(node=>node.open),false,'late result must not open a modal');
  await page.getByTestId('nav-settings').click();await page.locator('#smart-reply-last').click();await page.getByTestId('smart-reply-result-text').waitFor();assert.equal(await page.getByTestId('smart-reply-result-text').inputValue(),probe.reply);assert.equal(await page.getByTestId('smart-reply-result-text').getAttribute('readonly')!==null,true);assert.match(await page.getByTestId('smart-reply-result-source').textContent(),/Public smart reply fixture/);assert.ok((await page.getByTestId('smart-reply-result-source').textContent()).includes(fixture.peer));await page.locator('#smart-reply-result-close').click();await page.getByTestId('nav-workspace').click();assert.equal(await chat.locator('#message').inputValue(),'New user draft must survive');await noSend();pass('retained-result-ui','回填失败保留结果，真实查看入口显示原账号/会话，不自动弹窗或覆盖新草稿');
  phase='conversation-change';fixture=await messages(['Before switching peer']);probe={kind:'hold',reply:'Old peer reply'};await clickAndRequest(fixture,probe);await chat.evaluate(()=>{document.body.dataset.freeConversation='public-after-switch';});await until(()=>page.evaluate(()=>currentView?.chatStatus?.conversationId==='public-after-switch'));await chat.locator('#message').fill('New peer draft must survive');probe.release();await until(()=>probe.request.aborted||fixture.button.isEnabled().catch(()=>false));await wait(150);assert.equal(await chat.locator('#message').inputValue(),'New peer draft must survive');await noSend();pass('conversation-change','等待时切换聊天，旧请求中止或拒绝回填，不串入新对象');
  phase='auxiliary-draft';await page.evaluate(()=>window.free.invoke('saveSettings',{doubleInput:true}));fixture=await messages(['Reply into auxiliary input'],{draft:'Native draft stays intact',double:true});probe={kind:'success',reply:'Public auxiliary answer'};await clickAndRequest(fixture,probe);await until(()=>chat.getByRole('textbox',{name:'原文辅助输入',exact:true}).inputValue().then(value=>value===probe.reply));await finished(fixture.button);assert.equal(await chat.locator('#message').inputValue(),'Native draft stays intact');await noSend();pass('auxiliary-draft','双框模式回填真实辅助textarea，原生草稿保持，无自动发送');
  await chat.screenshot({path:path.join(output,'auxiliary-success.png')});assert.deepEqual(pageErrors,[]);assert.deepEqual([...new Set(network)],[]);assert.equal((await page.evaluate(()=>window.free.invoke('getAIHistory'))).length,0);
  await stop();
}
async function stop(){
  if(!page||page.isClosed()||appProcess?.exitCode!==null)return;
  await page.evaluate(()=>window.free.invoke('saveSettings',{clientCloseType:2}));await page.evaluate(()=>window.free.invoke('window',{command:'close'})).catch(()=>{});await until(()=>appProcess.exitCode!==null,10000);assert.equal(appProcess.exitCode,0);normalExit=true;
}
main().catch(async error=>{failures.push({phase,message:error.message,stack:error.stack});process.exitCode=1;console.error(error.stack);if(chat&&!chat.isClosed())await chat.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}).finally(async()=>{
  if(!normalExit)try{await stop();}catch(error){failures.push({phase:'shutdown',message:error.message});process.exitCode=1;}
  if(browser)await browser.close().catch(()=>{});if(appProcess?.exitCode===null)appProcess.kill();if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  const after=hashes(),changed=sources.filter(file=>before[file]!==after[file]);if(changed.length){failures.push({phase:'source-identity',changed});process.exitCode=1;}
  const report={passed:failures.length===0,checkedAt:new Date().toISOString(),checks,failures,pageErrors,network:[...new Set(network)],normalExit,exitCode:appProcess?.exitCode,processEvents,before,after,changed,profile,output,requests:requests.map(({text,...entry})=>({...entry,textLength:text.length,textSha256:createHash('sha256').update(text).digest('hex')})),startupLog:startupLog.slice(-3500)};
  const serialized=JSON.stringify(report,null,2);fs.writeFileSync(path.join(output,'results.json'),serialized);fs.writeFileSync(path.join(outputRoot,'desktop-results.json'),serialized);console.log(JSON.stringify({passed:report.passed,checks:checks.length,failures,output}));
});
