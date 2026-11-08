'use strict';
// Production Electron/main/Bridge/renderer/preload, public legacy contract DOMs
// served by exact-origin routes, and a loopback OpenAI-format service only.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto'),assert=require('node:assert/strict');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/platform-adapters');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),checks=[],requests=[],errors=[],blockedRequests=[];
const sourceFiles=['src/main.cjs','src/core.cjs','src/chat-bridge.cjs','src/chat-preload.cjs','src/renderer/app.js'];
const sourceHashes=()=>Object.fromEntries(sourceFiles.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')])),sourceBefore=sourceHashes();
const contracts=[
  {platform:'google-chat',url:'https://mail.google.com/chat/u/0/',id:'public@example.test'},
  {platform:'google-voice',url:'https://voice.google.com/u/0/messages?itemId=t.public-1',id:'t.public-1'},
  {platform:'google-messages',url:'https://messages.google.com/web/conversations/public-1',id:'public-1'},
  {platform:'line-business',url:'https://manager.line.biz/account/public/chat/public-peer',id:'public-peer'},
  {platform:'zoom',url:'https://app.zoom.us/wc/team-chat',id:'public-peer'}
];
let app,page,guest,server,accountId,error='',passed=false;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,timeout=20000){let last;const end=Date.now()+timeout;while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(value){last=value;}await delay(35);}throw last||Error('platform contract wait timed out');}
const state=()=>page.evaluate(()=>free.invoke('getState')),events=()=>page.evaluate(()=>window.platformAdapterEvents);
const nativeEditor=(mode='send')=>guest.locator(`[data-fixture-editor="${mode}"]`);
const auxiliary=()=>guest.getByRole('textbox',{name:'原文辅助输入',exact:true});
const sent=()=>guest.evaluate(()=>fixture.sent);
function pass(value){checks.push(value);console.log('PASS '+value);}

function contractHTML({platform,url}){
  const incoming='Public '+platform+' incoming',stamp=new Date(2020,0,1,12).getTime();
  let body,setup='';
  if(platform==='google-chat'){
    body=`<header><span data-hovercard-id="public@example.test">Public contact</span></header><main role="main"><div jscontroller="PublicTime" jsdata="PublicTime"><time data-absolute-timestamp="${stamp}"></time><c-wiz data-creator-id="public-peer"><span data-member-id="public-peer" data-is-message><img alt="Public avatar" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="></span><div id="public-message" jsname="PublicText" jsaction="PublicText" jscontroller="PublicText">${incoming}</div></c-wiz></div></main><div data-is-room-compose-postbar><div data-has-help-me-refine-settings><div contenteditable="true" aria-multiline="true" data-fixture-editor="send"></div><button jsname="GBTyxb" data-fixture-send="send">Send</button></div></div>`;
  }else if(platform==='google-voice'){
    body=`<gv-text-message-item><div class="incoming"></div><div class="container"><span class="cdk-visually-hidden">Wednesday, January 1 2020, 12:00 PM.</span></div><div class="subject-content-container"><div class="content">${incoming}</div></div></gv-text-message-item><div class="message-input-container"><textarea data-fixture-editor="send"></textarea></div><button data-fixture-send="send"><span svgicon="send">Send</span></button>`;
  }else if(platform==='google-messages'){
    body=`<a routerlinkactive="selected" aria-selected="true" href="${url}">Public contact</a><mw-conversation-container><mws-text-message-part aria-label="Public message 2020年1月1日 12:00"><div class="text-msg-container"><div class="text-msg msg-content">${incoming}</div></div></mws-text-message-part></mw-conversation-container><div class="input-area"><textarea data-fixture-editor="send"></textarea></div><button class="send-button" data-fixture-send="send">Send</button>`;
  }else if(platform==='line-business'){
    body=`<section id="content-secondary"><div class="sub-header">Public contact</div><div class="chat-secondary"><div class="chat-body" id="public-line-row"><div class="chat-item"><span class="user-select-text">${incoming}</span></div></div></div><div id="editable-unit"><div id="editor"></div><input type="submit" value="Send" data-fixture-send="send"></div></section>`;
    setup=`document.querySelector('.sub-header').__vue__={isUserChat:true};document.querySelector('#editable-unit').__vue__={setValue(){throw Error('The metadata reader must never invoke Vue setters');}};document.querySelector('#public-line-row').__vue__={messageModel:{timestamp:${stamp}}};const shadow=document.querySelector('#editor').attachShadow({mode:'open'});shadow.innerHTML='<style>textarea{display:block;width:600px;height:90px;font:16px sans-serif}</style><textarea data-fixture-editor="send" aria-label="Public LINE native draft"></textarea>';`;
  }else{
    body=`<aside data-observer-list-item-id="public-peer" class="public-activated">Public contact</aside><section data-testid="active_panel"><article data-message-id="public-message-1" id="public-zoom-row"><div class="_textContent_1iev9_34">${incoming}</div></article>${Object.entries({send:['chat_box','send_btn'],reply:['reply_chat_box','reply_send_btn'],edit:['edit_chat_box','edit_send_btn']}).map(([mode,[input,button]])=>`<div data-fixture-mode="${mode}" ${mode==='send'?'':'hidden'}><div data-testid="${input}"><div contenteditable="true" data-fixture-editor="${mode}"></div></div><button data-testid="${button}" data-fixture-send="${mode}">${mode}</button></div>`).join('')}</section>`;
    setup=`document.querySelector('#public-zoom-row').__reactProps$public={children:[{props:{message:{time:${stamp}}}}]};`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';img-src data:;connect-src 'none'"><title>Public ${platform} contract</title><style>body{margin:20px;font:16px sans-serif}header,main,section,gv-text-message-item,mw-conversation-container,c-wiz{display:block;padding:8px}button,input[type=submit]{padding:8px 16px;margin:10px}[contenteditable],textarea{display:block;box-sizing:border-box;width:600px;min-height:70px;padding:8px;border:1px solid #888;font:16px sans-serif}[hidden]{display:none!important}#editor{display:block;min-height:90px}.user-select-text,.content,.msg-content,._textContent_1iev9_34{display:block;margin:8px;padding:8px;background:#eee}</style></head><body>${body}<script>
  ${setup}
  window.fixture={platform:${JSON.stringify(platform)},sent:[],inputs:[],accepted:{},acceptNative:true};
  const editors=()=>[...document.querySelectorAll('[data-fixture-editor]'),...(document.querySelector('#editor')?.shadowRoot?.querySelectorAll('[data-fixture-editor]')||[])];
  const value=element=>'value'in element?element.value:element.innerText;
  for(const element of editors())element.addEventListener('input',event=>{const mode=element.dataset.fixtureEditor;fixture.inputs.push({mode,trusted:event.isTrusted,value:value(element)});if(fixture.acceptNative&&event.isTrusted)fixture.accepted[mode]=value(element);else if(fixture.platform==='line-business')element.value=fixture.accepted[mode]||'';});
  for(const button of document.querySelectorAll('[data-fixture-send]'))button.addEventListener('click',event=>{event.preventDefault();const mode=button.dataset.fixtureSend,element=editors().find(value=>value.dataset.fixtureEditor===mode),text=value(element);if(fixture.platform==='line-business'&&fixture.accepted[mode]!==text)return;fixture.sent.push({mode,text});if('value'in element)element.value='';else element.replaceChildren();fixture.accepted[mode]='';});
  fixture.setMode=mode=>{for(const section of document.querySelectorAll('[data-fixture-mode]'))section.hidden=section.dataset.fixtureMode!==mode;editors().find(value=>value.dataset.fixtureEditor===mode)?.focus();};
  fixture.addMode=mode=>{document.querySelector('[data-fixture-mode="'+mode+'"]').hidden=false;};
  fixture.current=mode=>value(editors().find(element=>element.dataset.fixtureEditor===mode));
  </script></body></html>`;
}

async function stage(source,{mode='send',baseline='Public native baseline'}={}){
  if(await nativeEditor(mode).count())await nativeEditor(mode).fill(baseline);
  await auxiliary().fill(source);const offset=(await events()).length;await auxiliary().press('Enter');
  const event=await until(async()=>(await events()).slice(offset).find(value=>value.accountId===accountId&&value.original===source&&value.stage==='ready'));
  assert.equal(event.inputMode,'auxiliary');assert.equal(event.automatic,false);
  await until(()=>guest.evaluate(({mode,text})=>fixture.current(mode)===text,{mode,text:event.text}));
  assert.equal(await page.locator('#modal').evaluate(element=>element.open),false);return event;
}
async function submit(source,mode='send'){
  const before=(await sent()).length,prepared=await stage(source,{mode});assert.equal((await sent()).length,before);
  await auxiliary().press('Enter');await until(async()=>(await sent()).length===before+1);
  assert.deepEqual((await sent()).at(-1),{mode,text:prepared.text});assert.equal(await auxiliary().inputValue(),'');
  assert.equal(requests.filter(value=>value.text===source).length,1);
  const platform=await guest.evaluate(()=>fixture.platform),requiresHostInsert=['google-chat','line-business','zoom'].includes(platform);
  assert.ok((await guest.evaluate(()=>fixture.inputs)).some(value=>value.mode===mode&&(!requiresHostInsert||value.trusted)&&value.value===prepared.text),'replacement must reach the editor input path; host insertText must produce its native input event');
  return prepared;
}

(async()=>{
  server=http.createServer((req,res)=>{let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{try{
    assert.equal(req.url,'/v1/chat/completions');const input=JSON.parse(body),text=input.messages.at(-1).content,reply='Public translated: '+text;
    requests.push({path:req.url,text,reply});res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:reply}}]}));
  }catch(value){errors.push(value.message);res.writeHead(500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'Public mock rejected request'}}));}});});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env,timeout:30000});page=await app.firstWindow();page.setDefaultTimeout(18000);page.on('pageerror',value=>errors.push(value.message));
  await app.context().route(/^https?:\/\//,route=>{
    const url=route.request().url(),contract=contracts.find(value=>value.url===url);
    if(contract)return route.fulfill({contentType:'text/html',body:contractHTML(contract)});
    blockedRequests.push({url,resourceType:route.request().resourceType()});return route.abort('blockedbyclient');
  });
  await page.getByTestId('platform-demo').waitFor();
  await page.evaluate(()=>{window.platformAdapterEvents=[];free.onChat(value=>window.platformAdapterEvents.push(value));});
  await page.evaluate(endpoint=>free.invoke('saveSettings',{doubleInput:true,confirmSend:false,historyTranslation:true,messageSound:false,messageNotice:'off',translation:{provider:'openai',endpoint,model:'public-platform-fixture',apiKey:'public-fixture-key'}}),'http://127.0.0.1:'+server.address().port+'/v1');
  for(const contract of contracts){
    await page.evaluate(contract=>free.invoke('saveAccount',{platform:contract.platform,url:contract.url,name:'Public '+contract.platform,translation:{incoming:true,outgoing:true,group:false,to:'zh',outgoingTo:'en',prohibitChinese:false}}),contract);accountId=(await state()).selectedId;
    await page.getByTestId('nav-workspace').click();guest=await until(()=>app.context().pages().find(value=>value!==page&&value.url()===contract.url));guest.on('pageerror',value=>errors.push(value.message));
    await guest.waitForFunction(()=>!!window.fixture);await until(()=>page.evaluate(id=>currentView?.accountId===id&&currentView.chatStatus?.canCompose&&currentView.chatStatus?.conversationType==='private'&&currentView.chatStatus?.conversationId,accountId));
    assert.equal(await page.evaluate(()=>currentView.chatStatus.conversationId),contract.id);
    await guest.locator('[data-free-translation] .hg-translate-res').first().waitFor();
    assert.equal(await guest.locator('[data-free-translation] .hg-translate-res').first().innerText(),'Public translated: Public '+contract.platform+' incoming');
    assert.equal(requests.filter(value=>value.text==='Public '+contract.platform+' incoming').length,1);
    await until(()=>auxiliary().isEnabled());pass(contract.platform+'-stable-private-identity-and-received-history-translation-through-production-bridge');
    if(contract.platform==='zoom'){
      for(const mode of ['send','reply','edit']){await guest.evaluate(mode=>fixture.setMode(mode),mode);await until(()=>nativeEditor(mode).isVisible());await submit('公开 zoom '+mode+' source',mode);}
      pass('zoom-send-reply-edit-use-the-matched-native-editor-and-own-button-once');
      await guest.evaluate(()=>fixture.setMode('send'));const before=(await sent()).length,staged=await stage('公开 zoom invalidate staged source');
      await guest.evaluate(()=>fixture.addMode('reply'));
      const invalidated=await until(async()=>(await events()).find(value=>['cancelled','cancel-failed'].includes(value.stage)&&value.requestId===staged.requestId));
      // An ambiguous editor must not be written merely to produce a successful
      // restore acknowledgement. The bounded refusal is the correct result.
      if(invalidated.stage==='cancel-failed')assert.match(invalidated.error,/取消期间.*无法确认原草稿恢复/);
      await until(()=>page.evaluate(()=>currentView.chatStatus?.canCompose===false));assert.equal(await auxiliary().isDisabled(),true);await guest.keyboard.press('Enter');await delay(200);assert.equal((await sent()).length,before);
      pass('zoom-T11-new-visible-mode-invalidates-staged-translation-without-clicking-another-button');
    }else{
      await submit('公开 '+contract.platform+' source');pass(contract.platform+'-two-distinct-enters-stage-then-submit-via-native-editor-once');
      if(contract.platform==='line-business'){
        const before=(await sent()).length;await nativeEditor().fill('Public LINE rejection baseline');await guest.evaluate(()=>fixture.acceptNative=false);await auxiliary().fill('公开 LINE rejected replacement');const offset=(await events()).length;await auxiliary().press('Enter');
        // The API succeeded; rejected native staging invalidates this intent.
        // Verify both the bound cancellation and the visible editor failure,
        // rather than misclassifying it as an HTTP translation failure.
        await until(async()=>(await events()).slice(offset).some(value=>value.original==='公开 LINE rejected replacement'&&value.stage==='cancelled'&&value.error.includes('翻译填入未完成')));
        await until(()=>page.evaluate(()=>currentView.chatStatus?.reason.includes('网页输入框未接受译文')));
        assert.equal((await sent()).length,before);assert.equal(await nativeEditor().inputValue(),'Public LINE rejection baseline');assert.equal(await auxiliary().inputValue(),'公开 LINE rejected replacement');
        pass('line-shadow-textarea-host-insertText-must-be-accepted-by-page-model-or-send-stops');
      }
    }
    await guest.screenshot({path:path.join(output,contract.platform+'.png')});
    await page.evaluate(id=>free.invoke('suspendAccount',{id}),accountId);await until(()=>guest.isClosed());guest=null;
  }
  assert.deepEqual(errors,[]);assert.deepEqual(sourceHashes(),sourceBefore);assert.ok(requests.length>=12);passed=true;
})().catch(value=>{error=value.stack;console.error(error);process.exitCode=1;}).finally(async()=>{
  if(app)await app.close().catch(()=>{});if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,checks,error,errors,requests,blockedRequests,sourceBefore,sourceAfter:sourceHashes(),profile,realDataTouched:false,originalExecuted:false,realMessageSent:false,externalApiCalled:false,notCovered:['real-site-login-and-current-DOM-compatibility','attachments-and-audio','reliable-new-message-counts','group-and-channel-contracts','Google-stable-message-IDs-and-smart-reply']},null,2));
  console.log(JSON.stringify({passed,checks,output}));
});
