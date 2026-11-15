'use strict';
// Production UI/IPC/clients; only HTTP is replaced with public contract fixtures.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
let pw;try{pw=require('playwright');}catch{pw=require(process.env.FREE_PLAYWRIGHT_PATH||'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');}
const root=path.resolve(__dirname,'..'),base=path.join(root,'output/service-settings-ui');fs.mkdirSync(base,{recursive:true});
const output=fs.mkdtempSync(path.join(base,'run-')),profile=path.join(output,'profile'),checks=[],errors=[],allRequests=[];
const GEMINI='https://generativelanguage.googleapis.com/v1beta',MODEL='gemini-3.5-flash-lite',OTHER='gemini-3.8-flash';
let app,page,passed=false,error='',phase='launch';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label,timeout=18000){for(const end=Date.now()+timeout;Date.now()<end;){if(await fn())return;await delay(30);}throw Error(label+' timed out');}
const state=()=>page.evaluate(()=>free.invoke('getState'));
const requests=()=>app.evaluate(()=>__serviceRequests);
const pass=name=>{checks.push(name);console.log('PASS '+name);};
const status=kind=>page.locator('#'+(kind==='voice'?'voice-test-status':kind+'-test-result'));
async function model(kind,value){const select=page.locator('#setting-'+kind+'-model');if(await select.locator('option').evaluateAll((nodes,value)=>nodes.some(node=>node.value===value),value))await select.selectOption(value);else{await select.selectOption('__custom__');await page.locator('#setting-'+kind+'-custom-model').fill(value);}}
async function testService(kind,{success=true}={}){await page.locator('#'+kind+'-test').click();await until(()=>page.locator('#'+kind+'-test').isEnabled(),kind+' test');assert.match(await status(kind).textContent(),success?(kind==='voice'?/^转写测试成功：/:/^测试成功：/):/^测试失败：/);}
async function save(){await page.getByTestId('save-settings').click();await until(()=>page.evaluate(()=>!settingsDirty),'save');}
async function snapshotRequests(){if(app)allRequests.push(...await requests());}
async function launch(){
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile};for(const key of ['ELECTRON_RUN_AS_NODE','FREE_REBUILD_DEBUG_PORT','FREE_REBUILD_READONLY_INSPECTION','FREE_REBUILD_METADATA_INSPECTION'])delete env[key];
  app=await pw._electron.launch({executablePath:path.join(root,'runtime/electron.exe'),cwd:root,env,timeout:30000});
  await app.evaluate(({session},wav)=>{
    const assert=process.getBuiltinModule('node:assert').strict;globalThis.__serviceRequests=[];globalThis.__serviceHold='';globalThis.__serviceFailure=false;
    const google=async url=>{assert.equal(new URL(String(url)).origin,'https://translate.googleapis.com');__serviceRequests.push({kind:'google',url:String(url)});return Response.json([[['公开 Google 译文']]]);};
    session.fromPartition('flyme-google-translation',{cache:false}).fetch=google;
    globalThis.fetch=async(url,options={})=>{
      const target=new URL(String(url)),headers=new Headers(options.headers),body=options.body?JSON.parse(options.body):null;
      assert.ok(['api.openai.com','generativelanguage.googleapis.com','service-fixture.invalid','translate.googleapis.com'].includes(target.hostname),'Unexpected fixture destination');
      if(target.hostname==='translate.googleapis.com')return google(url);
      const native=target.hostname==='generativelanguage.googleapis.com'&&!target.pathname.includes('/openai/'),models=target.pathname.endsWith('/models');
      const audio=!!body?.contents?.some(content=>content.parts?.some(part=>part.inlineData));
      const kind=models?'models':audio?'audio':'text',item={kind,native,url:String(url),body,key:headers.get('x-goog-api-key')||'',auth:headers.get('authorization')||''};__serviceRequests.push(item);
      if(native){assert.ok(item.key,'Gemini must carry the public fixture Key');assert.equal(item.auth,'');}
      if(__serviceHold===kind)await new Promise(resolve=>{globalThis.__serviceRelease=resolve;});
      if(__serviceFailure&&!models)return Response.json({error:{message:'Public fixture failure'}},{status:503});
      if(models){
        if(native)return Response.json({models:[...['gemini-3.5-flash-lite','gemini-3.8-flash',...(item.key==='public-old-model-key'?['gemini-public-old-key']:[])].map(name=>({name:'models/'+name,supportedGenerationMethods:['generateContent']})),{name:'models/embedding-public-fixture',supportedGenerationMethods:['embedContent']}]});
        return Response.json({data:[{id:'gpt-6-luna'},{id:'public-custom-model'}]});
      }
      if(native){
        assert.match(target.pathname,/\/models\/gemini-[\w.-]+:(?:generateContent|streamGenerateContent)$/);assert.equal(options.method,'POST');assert.ok(Array.isArray(body.contents));assert.equal(Object.hasOwn(body,'messages'),false);
        if(audio){const data=body.contents.flatMap(content=>content.parts).find(part=>part.inlineData).inlineData;assert.equal(data.data,wav,'Only the bundled public WAV may upload');assert.equal(data.mimeType,'audio/wav');}
        else{assert.ok(body.contents.some(content=>content.role==='user'));if(body.contents.at(-1).parts.at(-1).text==='Reply with OK.')assert.equal(body.systemInstruction,undefined,'The fixed AI probe has no added system prompt');else assert.ok(body.systemInstruction?.parts?.length,'Translation carries its original system instruction');}
        const text=audio?'Public Gemini audio transcript':'公开 Gemini 译文',candidate={candidates:[{content:{role:'model',parts:[{text}]},finishReason:'STOP'}]};
        if(target.pathname.endsWith(':streamGenerateContent')){assert.equal(target.search,'?alt=sse');return new Response('data: '+JSON.stringify(candidate)+'\n\n',{headers:{'content-type':'text/event-stream'}});}
        assert.equal(target.search,'');return Response.json(candidate);
      }
      assert.match(target.pathname,/\/chat\/completions$/);assert.ok(body.messages);return Response.json({choices:[{message:{content:'公开兼容译文'}}]});
    };
  },fs.readFileSync(path.join(root,'src/renderer/assets/voice-test.wav')).toString('base64'));
  await app.context().route('**/*',route=>['file:','data:','about:'].includes(new URL(route.request().url()).protocol)?route.continue():route.abort());
  page=await app.firstWindow();page.setDefaultTimeout(12000);page.on('pageerror',reason=>errors.push(reason.message));await page.getByTestId('nav-settings').waitFor();await until(()=>page.evaluate(()=>localeInitialized),'locale');await page.getByTestId('nav-settings').click();
  assert.equal(path.resolve((await state()).runtime.dataDir),profile);assert.equal((await state()).accounts.length,0);
}
(async()=>{
  await launch();const initial=await state();
  phase='catalogue-without-key';assert.equal(await page.locator('#translation-models-load,#ai-models-load,#voice-models-read').count(),0);
  for(const kind of ['translation','ai','voice']){
    await page.locator('#setting-'+kind+'-provider').selectOption('gemini');
    assert.equal(await page.locator('#setting-'+kind+'-endpoint').inputValue(),GEMINI);assert.equal(await page.locator('#setting-'+kind+'-endpoint').evaluate(node=>node.readOnly),true);
    assert.equal(await page.locator('#setting-'+kind+'-model').evaluate(node=>node.tagName),'SELECT');
    for(const value of [MODEL,OTHER])assert.equal(await page.locator('#setting-'+kind+'-model option[value="'+value+'"]').count(),1);
    assert.equal(await page.locator('#setting-'+kind+'-model option[value="__custom__"]').count(),0);assert.equal(await page.locator('#'+kind+'-custom-model-field').isVisible(),false);await model(kind,MODEL);
  }
  assert.equal((await requests()).length,0,'Built-in choices require neither Key nor HTTP');pass('All three official Gemini selectors are usable before a Key, with no custom model input or read button');
  phase='native-three-draft-tests';await page.locator('#setting-voice-reuse-translation').uncheck();await page.locator('#setting-voice-enabled').check();
  for(const [kind,key]of [['translation','public-gemini-key'],['ai','public-ai-key'],['voice','public-voice-key']]){await page.locator('#setting-'+kind+'-key').fill(key);await page.locator('#setting-'+kind+'-key').blur();}
  await until(async()=>/已验证/.test(await page.locator('#translation-model-list-status').textContent()),'native model list');
  const configBytes=()=>fs.existsSync(path.join(profile,'state.json'))?fs.readFileSync(path.join(profile,'state.json')):null,before=configBytes();
  await page.getByTestId('save-settings').click();assert.equal(await page.evaluate(()=>settingsDirty),true);assert.deepEqual((await state()).settings,initial.settings);
  for(const kind of ['translation','ai','voice'])await testService(kind);
  assert.match(await status('voice').textContent(),/Public Gemini audio transcript.*文字译文：公开 Gemini 译文/);assert.deepEqual(configBytes(),before);assert.deepEqual((await state()).settings,initial.settings);await save();
  const saved=await state();for(const kind of ['translation','ai','voice']){assert.equal(saved.settings[kind].provider,'gemini');assert.equal(saved.settings[kind].endpoint,GEMINI);assert.equal(saved.settings[kind].hasApiKey,true);}
  assert.equal(saved.settings.voice.enabled,true);assert.equal(saved.settings.voice.audioModel,MODEL);await page.locator('#setting-translation-provider').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,'native-services.png')});pass('Translation, AI and fixed-WAV voice drafts use native Gemini, show transcript/translation, and persist only after successful tests');
  phase='saved-key-isolation';for(const kind of ['translation','ai','voice'])await testService(kind);
  let observed=await requests();assert.ok(observed.some(item=>item.kind==='text'&&item.key==='public-ai-key'));assert.ok(observed.some(item=>item.kind==='audio'&&item.key==='public-voice-key'));
  await page.locator('#setting-voice-provider').selectOption('openai');await model('voice','gpt-transcribe');await page.locator('#setting-voice-reuse-translation').check();const count=(await requests()).length;
  await testService('voice',{success:false});assert.equal((await requests()).length,count,'A different provider cannot upload using the Gemini text Key');
  await page.locator('#setting-voice-provider').selectOption('gemini');await model('voice',MODEL);await page.locator('#setting-voice-reuse-translation').uncheck();await testService('voice');await save();assert.equal((await requests()).findLast(item=>item.kind==='audio').key,'public-voice-key');pass('Saved Keys stay separate across text/AI/voice and incompatible voice reuse fails before upload');
  phase='independent-voice-invalid-text';const beforeIndependent=structuredClone((await state()).settings),independentRequests=(await requests()).length;
  const independent=await page.evaluate(async()=>{
    const draft=serviceSettings.read('voice'),translationDraft={provider:'openai',endpoint:'invalid-public-endpoint',model:'public-invalid-text-model',apiKey:''};
    if(draft.reuseTranslation)throw Error('Independent voice fixture must not reuse text credentials');
    return {models:await free.invoke('voiceModels',{draft,translationDraft}),test:await free.invoke('testVoice',{draft,translationDraft})};
  });
  assert.deepEqual(independent.models.models,[MODEL,OTHER]);assert.equal(independent.test.transcript,'Public Gemini audio transcript');assert.equal(typeof independent.test.translationError,'string');assert.ok(independent.test.translationError.length);assert.equal(independent.test.translation,undefined);
  assert.deepEqual((await requests()).slice(independentRequests).map(item=>item.kind),['models','audio']);assert.deepEqual((await state()).settings,beforeIndependent);pass('Independent voice model lookup and transcription survive an invalid text draft; its separate translationError is explicit');
  phase='restart-native';const persisted=structuredClone((await state()).settings);await snapshotRequests();await app.close();app=null;await launch();assert.deepEqual((await state()).settings,persisted);
  for(const kind of ['translation','ai','voice']){assert.equal(await page.locator('#setting-'+kind+'-provider').inputValue(),'gemini');await testService(kind);}pass('All three native Gemini settings and encrypted Keys survive a real process restart');
  phase='stale-model-list';await app.evaluate(()=>{__serviceHold='models';});await page.locator('#setting-translation-key').fill('public-old-model-key');await page.locator('#setting-translation-key').blur();await until(()=>app.evaluate(()=>typeof __serviceRelease==='function'),'held old Key model list');
  await app.evaluate(()=>{__serviceHold='';});await page.locator('#setting-translation-key').fill('public-new-model-key');await page.locator('#setting-translation-key').blur();await until(async()=>/已验证/.test(await page.locator('#translation-model-list-status').textContent()),'new Key model list');await app.evaluate(()=>{__serviceRelease();delete globalThis.__serviceRelease;});await delay(150);
  assert.equal(await page.locator('#setting-translation-model option[value="gemini-public-old-key"]').count(),0);await testService('translation');await save();pass('A delayed model list from an older Key cannot alter the current options or approve its draft');
  phase='stale-test';await model('translation',OTHER);await app.evaluate(()=>{__serviceHold='text';});await page.locator('#translation-test').click();await until(()=>app.evaluate(()=>typeof __serviceRelease==='function'),'held text request');await model('translation',MODEL);await app.evaluate(()=>{__serviceHold='';__serviceRelease();delete globalThis.__serviceRelease;});await until(()=>page.locator('#translation-test').isEnabled(),'stale completion');assert.doesNotMatch(await status('translation').textContent(),/^测试成功/);
  await page.locator('#setting-translation-prompt').fill('Public newer translation preference.');await page.getByTestId('save-settings').click();assert.equal((await state()).settings.translation.prompt,'');await testService('translation');await save();pass('Editing a held test discards its late approval and requires the current draft to pass');
  phase='failure-retains-draft';await model('ai',OTHER);await app.evaluate(()=>{__serviceFailure=true;});await testService('ai',{success:false});assert.equal(await page.locator('#setting-ai-model').inputValue(),OTHER);assert.equal((await state()).settings.ai.model,MODEL);await app.evaluate(()=>{__serviceFailure=false;});await testService('ai');await save();pass('Native Gemini errors stay visible and preserve both the editable draft and the last saved service');
  phase='google-with-independent-gemini-voice';await page.locator('#setting-translation-provider').selectOption('google');
  for(const id of ['translation-model-field','translation-endpoint-field','translation-key-field','translation-prompt-field','translation-prompt-controls','translation-model-list-status','translation-key-status'])assert.equal(await page.locator('#'+id).isVisible(),false,id+' must be hidden');
  await testService('translation');await testService('voice');assert.match(await status('voice').textContent(),/Public Gemini audio transcript.*文字译文：公开 Google 译文/);await save();assert.equal((await state()).settings.translation.provider,'google');assert.equal((await state()).settings.voice.provider,'gemini');assert.equal((await requests()).findLast(item=>item.kind==='audio').key,'public-voice-key');pass('Google hides API/model/Key fields and translates the transcript from independent native Gemini voice');
  phase='legacy-custom-preserved';await page.locator('#setting-translation-provider').selectOption('custom');await page.locator('#setting-translation-endpoint').fill(GEMINI+'/openai');await model('translation','public-legacy-compatible-model');await page.locator('#setting-translation-key').fill('public-legacy-compatible-key');await testService('translation');await save();assert.equal((await requests()).findLast(item=>item.kind==='text').auth,'Bearer public-legacy-compatible-key');assert.equal((await state()).settings.translation.provider,'openai');
  await snapshotRequests();await app.close();app=null;await launch();assert.equal(await page.locator('#setting-translation-provider').inputValue(),'custom');assert.equal(await page.locator('#setting-translation-endpoint').inputValue(),GEMINI+'/openai');assert.equal(await page.locator('#setting-translation-model').inputValue(),'public-legacy-compatible-model');assert.equal((await state()).settings.voice.provider,'gemini');await testService('translation');pass('A saved legacy Gemini-compatible custom endpoint/model remains explicit and is not silently migrated');
  await page.locator('#setting-voice-provider').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,'three-services.png')});const persistedBytes=fs.readFileSync(path.join(profile,'state.json'),'utf8');assert.doesNotMatch(persistedBytes,/public-(?:gemini|ai|voice|new-model|legacy-compatible)-key/);assert.deepEqual(errors,[]);passed=true;
})().catch(reason=>{error=reason.stack;console.error(error);process.exitCode=1;}).finally(async()=>{await snapshotRequests().catch(()=>{});if(app)await app.close().catch(()=>{});fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({passed,phase,checks,error,errors,requests:allRequests,profile,transportMocked:true,realDataTouched:false,realApiCalled:false},null,2));console.log(JSON.stringify({passed,phase,checks:checks.length,output}));});
