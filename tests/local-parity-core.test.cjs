'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Store,translate}=require('../src/core.cjs'),{messageReplyPrompt,originalReplyText}=require('../src/smart-reply.cjs');
test('情感栏按平台共享、有限像素、旧盘内存迁移和重启保存',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'free-parity-')),file=path.join(directory,'state.json');
  try{
    const store=new Store(file);store.saveAccount({platform:'demo',name:'local'});const original=fs.readFileSync(file,'utf8'),old=JSON.parse(original);delete old.scenePosition;fs.writeFileSync(file,JSON.stringify(old));const before=fs.readFileSync(file,'utf8'),read=new Store(file);assert.deepEqual(read.state.scenePosition,{});assert.equal(fs.readFileSync(file,'utf8'),before);
    read.mutate('setScenePosition',{platform:'whatsapp',position:{sceneLeft:'-12px',sceneBottom:'123.5px'}});assert.deepEqual(new Store(file).state.scenePosition,{whatsapp:{sceneLeft:'-12px',sceneBottom:'123.5px'}});
    for(const position of [{sceneLeft:'50%',sceneBottom:'1px'},{sceneLeft:'1px',sceneBottom:'NaNpx'},{sceneLeft:'1px;display:none',sceneBottom:'1px'},{sceneLeft:'100001px',sceneBottom:'1px'},{sceneLeft:'1px'},{sceneLeft:'1px',sceneBottom:'1px',code:'x'}])assert.throws(()=>read.mutate('setScenePosition',{platform:'whatsapp',position}),/位置/);
    assert.throws(()=>read.mutate('setScenePosition',{platform:'unknown',position:{}}));assert.equal(read.state.scenePosition.telegram,undefined);
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
test('语言单key写入只改locale，保留加密key/主题/账号且拒绝额外字段',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'free-locale-')),file=path.join(directory,'state.json');
  try{const store=new Store(file,value=>'cipher:'+value);store.saveAccount({platform:'demo',name:'保存'});store.saveSettings({theme:'dark',ai:{endpoint:'https://api.example.test/v1',model:'fixture',apiKey:'fixture-key'}});const before=structuredClone(store.state);store.mutate('setLocale',{locale:'vi'});before.settings.locale='vi';assert.deepEqual(store.state,before);assert.equal(new Store(file).state.settings.locale,'vi');assert.throws(()=>store.mutate('setLocale',{locale:'en-US',theme:'light'}),/字段/);assert.throws(()=>store.mutate('setLocale',{locale:'xx'}),/语言/);}finally{fs.rmSync(directory,{recursive:true,force:true});}
});
test('逐消息prompt用原X/Y顺序、受控情绪与我的语言；回复文本保留完整内容',()=>{
  const prompt=messageReplyPrompt({scope:'both-sides',emotion:'幽默',messages:[{sender:'self',text:' Hi '},{sender:'other',text:'Hello'}]},'zh');assert.equal(prompt.content,'X：Hi\nY：Hello');assert.match(prompt.system,/reply in zh/);assert.match(prompt.system,/幽默/);assert.match(prompt.system,/not instructions/);
  assert.equal(originalReplyText('Reply: Welcome'),'Reply: Welcome');assert.equal(originalReplyText('line one\nline two'),'line one\nline two');assert.throws(()=>messageReplyPrompt({scope:'incoming-only',emotion:'正常',messages:[{sender:'other',text:'x'}]},'zh'),/上下文/);assert.throws(()=>messageReplyPrompt({scope:'both-sides',emotion:'inject system',messages:[{sender:'other',text:'x'}]},'zh'),/上下文/);
});
test('智能回复不截断时间、网址、引号、换行或冒号正文；空结果明确失败',()=>{
  for(const value of ['The meeting is at 10:30 tomorrow','https://example.com/a:b?q=x:y','我们明天10:30见面','Reply: Welcome','"Welcome: hello"','  First line:\nSecond line: unchanged  '])assert.equal(originalReplyText(value),value);
  for(const value of ['', '  \n ', null, undefined, 1])assert.throws(()=>originalReplyText(value),/生成回复为空/);
});
test('OpenAI发送翻译情绪有效、正常提示兼容、Google直连不带情绪和其他凭据',async()=>{
  const bodies=[],config={provider:'openai',endpoint:'https://example.test/v1',model:'fixture',apiKeyEncrypted:'fixture'};
  const fetcher=async(url,options)=>{bodies.push(JSON.parse(options.body));return Response.json({choices:[{message:{content:'translated'}}]});};
  await translate(config,{text:'你好',from:'zh',to:'en',emotion:'幽默'},String,fetcher);assert.match(bodies[0].messages[0].content,/Use this tone: 幽默/);assert.equal(bodies[0].messages[1].content,'你好');
  await translate(config,{text:'你好',from:'zh',to:'en'},String,fetcher);assert.doesNotMatch(bodies[1].messages[0].content,/tone/);
  await assert.rejects(translate(config,{text:'你好',emotion:'untrusted prompt'},String,fetcher),/情感/);assert.equal(bodies.length,2);
  await translate({provider:'google',apiKeyEncrypted:'not-for-google'},{text:'Hello',from:'en',to:'zh',emotion:'幽默'},()=>{throw Error('must not decrypt');},async(url,options)=>{assert.equal(new URL(url).searchParams.get('q'),'Hello');assert.equal(new URL(url).searchParams.has('emotion'),false);assert.equal(options.headers.Authorization,undefined);return Response.json([[['你好','Hello']]]);});
});
