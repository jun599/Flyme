'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {Store,webURL,proxyConfig,completionURL,translate,askAI,MAX_CONFIG_BYTES,prohibitsChinese}=require('../src/core.cjs');
const testRoot=path.resolve(__dirname,'../output/tests');
fs.mkdirSync(testRoot,{recursive:true});
const temporary=()=>fs.mkdtempSync(path.join(testRoot,'run-'));

test('退役通知配置仅在内存忽略，保存保留账号、翻译及凭据',()=>{
  const dir=temporary();try{
    const file=path.join(dir,'state.json'),store=new Store(file,value=>'sealed:'+value);
    store.saveAccount({platform:'demo',name:'fixture'});
    store.saveSettings({theme:'dark',translation:{provider:'openai',endpoint:'https://api.example.test/v1',model:'fixture',apiKey:'fixture-key'}});
    const expected=structuredClone(new Store(file).state);
    assert.equal(Object.hasOwn(expected.settings,'messageNotice'),false);assert.equal(Object.hasOwn(expected.settings,'messageSound'),false);
    for(const mode of ['always','background','off']){
      fs.writeFileSync(file,JSON.stringify({...expected,settings:{...expected.settings,messageNotice:mode,messageSound:true}}));
      const before=fs.readFileSync(file,'utf8'),loaded=new Store(file);
      assert.deepEqual(loaded.state,expected);assert.equal(fs.readFileSync(file,'utf8'),before,'读取旧盘不写盘');
      loaded.saveSettings({messageNotice:mode,messageSound:true});assert.deepEqual(new Store(file).state,expected);
      assert.equal(Object.hasOwn(JSON.parse(fs.readFileSync(file,'utf8')).settings,'messageNotice'),false);
    }
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('语音服务默认关闭，独立模型/服务配置复用翻译凭据而不改文字配置',()=>{
  const dir=temporary();try{
    const store=new Store(path.join(dir,'state.json'),value=>'sealed:'+value);
    assert.equal(store.public().settings.voice.enabled,false);assert.equal(store.public().settings.voice.reuseTranslation,true);
    store.saveSettings({translation:{provider:'openai',endpoint:'https://text.invalid/v1',model:'public-text',apiKey:'public-text-key'}});
    const text=structuredClone(store.state.settings.translation);
    store.saveSettings({voice:{enabled:true,audioModel:'public-speech'}});
    assert.deepEqual(store.state.settings.translation,text);
    assert.deepEqual(store.voiceService(),{enabled:true,endpoint:text.endpoint,apiKeyEncrypted:'sealed:public-text-key',audioModel:'public-speech'});
    store.saveSettings({translation:{provider:'google'}});
    assert.equal(store.voiceService().endpoint,'https://text.invalid/v1');assert.equal(store.voiceService().apiKeyEncrypted,'sealed:public-text-key');
    store.saveSettings({voice:{reuseTranslation:false,endpoint:'https://voice.invalid/v1',apiKey:'public-voice-key'}});
    const saved=store.public();assert.equal(saved.settings.voice.hasApiKey,true);assert.ok(!('apiKeyEncrypted'in saved.settings.voice));assert.ok(!('apiKey'in saved.settings.voice));
    const sealed=store.state.settings.voice.apiKeyEncrypted;store.saveSettings({voice:{apiKey:''}});assert.equal(store.state.settings.voice.apiKeyEncrypted,sealed);
    store.saveSettings({voice:{endpoint:'https://new-voice.invalid/v1'}});assert.equal(store.voiceService().apiKeyEncrypted,'');
    store.saveSettings({voice:{apiKey:'replacement',clearApiKey:true}});assert.equal(store.voiceService().apiKeyEncrypted,'');
    assert.equal(store.state.settings.translation.model,'public-text');assert.equal(store.export().settings.voice.hasApiKey,undefined);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('语音旧模型迁移保留既有助手端点及密钥；无旧模型的配置不会自动上传',()=>{
  const dir=temporary();try{
    const file=path.join(dir,'state.json'),store=new Store(file,value=>'sealed:'+value);
    store.saveSettings({ai:{endpoint:'https://legacy.invalid/v1',model:'legacy-text',apiKey:'legacy-public'},audioModel:'legacy-audio'});
    const raw=JSON.parse(fs.readFileSync(file,'utf8'));delete raw.settings.voice;fs.writeFileSync(file,JSON.stringify(raw));
    const bytes=fs.readFileSync(file,'utf8'),loaded=new Store(file,value=>'sealed:'+value);
    assert.deepEqual(loaded.voiceService(),{enabled:false,endpoint:'https://legacy.invalid/v1',apiKeyEncrypted:'sealed:legacy-public',audioModel:'legacy-audio'});assert.equal(loaded.state.settings.voice.reuseTranslation,false);assert.equal(fs.readFileSync(file,'utf8'),bytes);
    raw.settings.audioModel='';fs.writeFileSync(file,JSON.stringify(raw));assert.equal(new Store(file).voiceService().enabled,false);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('无效语音配置不提交，不改变文字配置或凭据',()=>{
  const dir=temporary();try{
    const file=path.join(dir,'state.json'),store=new Store(file);
    store.saveSettings({theme:'dark'});const bytes=fs.readFileSync(file,'utf8');
    for(const voice of [{enabled:'yes'},{reuseTranslation:'true'},{enabled:true},{audioModel:'bad model'},{endpoint:'file:///private'},{endpoint:'https://user:secret@public.invalid'}])assert.throws(()=>store.saveSettings({voice}));
    assert.equal(fs.readFileSync(file,'utf8'),bytes);assert.equal(store.state.settings.voice.enabled,false);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('独立翻译工具语言单独保存、部分更新与重启保留，不修改账号及聊天语言',()=>{
  const dir=temporary();
  try {
    const file=path.join(dir,'state.json'),store=new Store(file);
    assert.deepEqual(store.state.settings.translationTool,{from:'auto',to:'zh'});
    store.saveAccount({platform:'whatsapp',translation:{from:'en',to:'zh',outgoingTo:'en',incoming:false,outgoing:false}});
    const id=store.state.selectedId;store.saveConversationTranslation({accountId:id,conversationId:'90001@lid',kind:'private',translation:{from:'fr',to:'ja'}});
    const before=structuredClone(store.state.accounts);
    store.saveSettings({translationTool:{from:'zh',to:'es'}});
    store.saveSettings({translationTool:{to:'de'}});
    assert.deepEqual(store.public().settings.translationTool,{from:'zh',to:'de'});
    assert.deepEqual(store.state.accounts,before);
    assert.deepEqual(new Store(file).state.settings.translationTool,{from:'zh',to:'de'});
    const bytes=fs.readFileSync(file,'utf8');
    for(const translationTool of [{to:'auto'},{from:'not a language'},[]])assert.throws(()=>store.saveSettings({translationTool}));
    assert.equal(fs.readFileSync(file,'utf8'),bytes,'无效语言不能改写配置或账号');
    const legacy=JSON.parse(bytes);delete legacy.settings.translationTool;fs.writeFileSync(file,JSON.stringify(legacy));
    const original=fs.readFileSync(file,'utf8'),loaded=new Store(file);
    assert.deepEqual(loaded.state.settings.translationTool,{from:'auto',to:'zh'});
    assert.deepEqual(loaded.state.accounts,before);assert.equal(fs.readFileSync(file,'utf8'),original,'旧配置缺省仅读取补值');
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('全新与缺省配置默认使用Google、自动翻译历史消息并去掉译文末尾句号',()=>{
  const dir=temporary();
  try {
    const file=path.join(dir,'state.json'),store=new Store(file);
    const defaults=value=>[value.translation.provider,value.historyTranslation,value.removeEndpoint];
    assert.deepEqual(defaults(store.state.settings),['google',true,true]);
    store.saveAccount({platform:'whatsapp'});
    const id=store.state.selectedId;
    assert.equal(store.state.accounts[0].translation.provider,'default');
    assert.deepEqual(store.translationService(id),{provider:'google',endpoint:'',model:''});
    store.saveSettings({theme:'dark'});
    assert.deepEqual(defaults(new Store(file).state.settings),['google',true,true],'无关设置保存后默认值保持');
    const legacy=store.export();
    delete legacy.settings.historyTranslation;delete legacy.settings.removeEndpoint;delete legacy.settings.translation.provider;
    const legacyFile=path.join(dir,'missing-settings.json'),bytes=JSON.stringify(legacy);
    fs.writeFileSync(legacyFile,bytes);
    const loaded=new Store(legacyFile);
    assert.deepEqual(defaults(loaded.state.settings),['google',true,true]);
    assert.deepEqual(loaded.translationService(id),{provider:'google',endpoint:'',model:''});
    assert.equal(fs.readFileSync(legacyFile,'utf8'),bytes,'读取缺省配置不擅自写盘');
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('新默认值不覆盖已保存的服务与历史翻译、末尾句号选择',()=>{
  const dir=temporary();
  try {
    const file=path.join(dir,'state.json'),store=new Store(file);
    store.saveAccount({platform:'whatsapp'});const id=store.state.selectedId;
    for(const provider of ['none','openai']){
      store.saveSettings({historyTranslation:false,removeEndpoint:false,translation:{provider,endpoint:'https://public.invalid/v1',model:'public-model'}});
      const bytes=fs.readFileSync(file,'utf8'),loaded=new Store(file);
      assert.equal(loaded.state.settings.translation.provider,provider);
      assert.equal(loaded.translationService(id).provider,provider,'跟随全局保留显式服务选择');
      assert.equal(loaded.state.settings.historyTranslation,false);
      assert.equal(loaded.state.settings.removeEndpoint,false);
      assert.equal(fs.readFileSync(file,'utf8'),bytes,'重启读取不强制迁移用户选择');
    }
    store.saveSettings({translation:{provider:'google'}});
    store.saveAccount({id,translation:{provider:'openai',model:'account-model'}});
    assert.equal(new Store(file).translationService(id).provider,'openai','账号显式通道继续覆盖全局默认');
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('禁中文是独立开关：只检查严格true与Han，不依赖收发翻译或语言',()=>{
  assert.equal(typeof prohibitsChinese,'function');
  for(const outgoing of [false,true])for(const incoming of [false,true])for(const [to,outgoingTo]of [['zh','en'],['en','zh'],['zh','ja'],['zh','ko']]){
    const translation=Object.freeze({prohibitChinese:true,outgoing,incoming,to,outgoingTo});
    for(const value of ['中文','English 中文','https://example.invalid/中文','漢字','𠀀'])assert.equal(prohibitsChinese(translation,value),true,JSON.stringify({translation,value}));
    for(const value of ['', 'Public English 123','안녕하세요','。！？','🙂'])assert.equal(prohibitsChinese(translation,value),false,JSON.stringify({translation,value}));
  }
  for(const prohibitChinese of [false,undefined,0,1,'true'])assert.equal(prohibitsChinese({prohibitChinese},'中文'),false);
});

test('新增账号三项翻译默认开启，显式关闭及旧盘缺省值在编辑、复制和重启后保持',()=>{
  const dir=temporary();
  try {
    const file=path.join(dir,'state.json'),store=new Store(file),flags=value=>[value.incoming,value.outgoing,value.prohibitChinese];
    for(const platform of ['whatsapp','whatsapp-pure','telegram-k','telegram-z','demo','custom']){
      store.saveAccount({platform,...(platform==='custom'?{url:'https://public.invalid/chat'}:{})});
      const account=store.state.accounts.find(a=>a.id===store.state.selectedId);
      assert.deepEqual(flags(account.translation),[true,true,true],platform);
      assert.equal(account.translation.group,false,'群组翻译不随这三项默认开启');
    }
    store.saveAccount({platform:'whatsapp',name:'保留关闭',translation:{incoming:false,outgoing:false,prohibitChinese:false}});
    const id=store.state.selectedId;
    store.saveAccount({id,name:'只改名称'});
    assert.deepEqual(flags(store.state.accounts.find(a=>a.id===id).translation),[false,false,false]);
    const loaded=new Store(file),original=loaded.state.accounts.find(a=>a.id===id);
    assert.deepEqual(flags(original.translation),[false,false,false]);
    loaded.saveAccount({platform:original.platform,name:'复制既有策略',translation:{...original.translation}});
    assert.deepEqual(flags(loaded.state.accounts.find(a=>a.id===loaded.state.selectedId).translation),[false,false,false]);
    const legacy=loaded.export(),old=legacy.accounts.find(a=>a.id===id);
    for(const field of ['incoming','outgoing','prohibitChinese'])delete old.translation[field];
    const legacyFile=path.join(dir,'legacy-fixture.json'),bytes=JSON.stringify(legacy);fs.writeFileSync(legacyFile,bytes);
    const restored=new Store(legacyFile);
    assert.equal(fs.readFileSync(legacyFile,'utf8'),bytes,'加载旧盘不写回');
    assert.deepEqual(flags(restored.state.accounts.find(a=>a.id===id).translation),[false,false,false]);
    restored.saveAccount({id,name:'旧账号只改名称'});
    assert.deepEqual(flags(new Store(legacyFile).state.accounts.find(a=>a.id===id).translation),[false,false,false]);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('账号、分组、排序、移除与重启持久化',()=>{
  const dir=temporary();
  try {
    const file=path.join(dir,'state.json'),store=new Store(file);
    store.mutate('saveGroup',{name:'销售'});
    const group=store.state.groups.find(g=>g.name==='销售');
    store.saveAccount({platform:'demo',name:'账号 A',groupId:group.id});
    const a=store.state.selectedId;
    assert.equal(store.state.accounts[0].translation.prohibitChinese,true);
    store.saveAccount({platform:'demo',name:'账号 B',groupId:group.id});
    const b=store.state.selectedId;
    assert.notEqual(a,b);
    store.mutate('moveAccount',{id:b,direction:'up'});
    assert.equal(store.state.horizontalOrder.demo[0],b);
    assert.equal(store.state.accounts[0].id,a,'账号实体数组不承担布局顺序');
    store.mutate('deleteGroup',{id:group.id});
    assert.equal(store.state.accounts.find(x=>x.id===a).groupId,'default');
    store.saveAccount({id:a,name:'改名',translation:{to:'en',incoming:false,prohibitChinese:true}});
    assert.equal(store.state.accounts.find(x=>x.id===a).translation.incoming,false);
    store.mutate('saveQuickReply',{title:'问候',text:'Hello',group:'常用'});
    const reloaded=new Store(file);
    assert.equal(reloaded.state.accounts.length,2);
    assert.equal(reloaded.state.accounts.find(x=>x.id===a).name,'改名');
    assert.equal(reloaded.state.accounts.find(x=>x.id===a).translation.prohibitChinese,true);
    const legacy=reloaded.export();delete legacy.accounts.find(x=>x.id===a).translation.prohibitChinese;
    const legacyFile=path.join(dir,'legacy-fixture.json');fs.writeFileSync(legacyFile,JSON.stringify(legacy));
    assert.equal(new Store(legacyFile).state.accounts.find(x=>x.id===a).translation.prohibitChinese,false);
    assert.equal(reloaded.state.quickReplies[0].text,'Hello');
    reloaded.mutate('deleteAccount',{id:a});
    assert.equal(reloaded.state.selectedId,b);
    assert.throws(()=>reloaded.mutate('deleteGroup',{id:'default'}),/不能删除/);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('输入边界、保存事务和密钥导出边界',()=>{
  const dir=temporary();
  try {
    const store=new Store(path.join(dir,'state.json'),s=>'encrypted:'+Buffer.from(s).toString('base64'));
    assert.throws(()=>webURL('javascript:alert(1)'),/HTTP/);
    assert.throws(()=>webURL('https://user:password@example.com'),/HTTP/);
    assert.throws(()=>store.saveAccount({platform:'custom',name:'x',url:'file:///C:/Windows'}),/HTTP/);
    const socks=proxyConfig({enabled:true,server:'socks5://127.0.0.1:1080',username:'u',password:'p'},{},value=>'encrypted:'+value);
    assert.equal(socks.username,'u');assert.equal(socks.passwordEncrypted,'encrypted:p');
    assert.throws(()=>proxyConfig({enabled:true,server:'socks4://127.0.0.1:1080',username:'u',password:'p'}),/SOCKS4/);
    assert.throws(()=>proxyConfig({enabled:true,server:'socks5://127.0.0.1:1080',username:'u',password:'p'.repeat(256)}),/255/);
    assert.equal(proxyConfig({enabled:true,server:'http://localhost:80'}).server,'http://localhost:80');
    assert.equal(proxyConfig({enabled:true,server:'https://localhost:443'}).server,'https://localhost:443');
    store.saveAccount({platform:'demo',name:'A',proxy:{enabled:true,server:'http://127.0.0.1:8080',username:'user',password:'secret-proxy'}});
    store.saveSettings({ai:{endpoint:'https://example.test/v1',model:'a',apiKey:'secret-ai'}});
    const key=store.state.settings.ai.apiKeyEncrypted;
    store.saveSettings({ai:{endpoint:'https://example.test/v1',model:'a'}});
    assert.equal(store.state.settings.ai.apiKeyEncrypted,key);
    const publicState=JSON.stringify(store.public()), exported=store.export();
    assert.ok(!publicState.includes('encrypted:'));
    assert.ok(!JSON.stringify(exported).includes('secret'));
    assert.equal(exported.accounts[0].proxy.username,undefined);
    const snapshot=JSON.stringify(store.state);
    assert.throws(()=>store.saveAccount({platform:'custom',url:'javascript:alert(1)'}),/HTTP/);
    assert.equal(JSON.stringify(store.state),snapshot);
    store.saveSettings({ai:{endpoint:'https://changed.example/v1',model:'a'}});
    assert.equal(store.state.settings.ai.apiKeyEncrypted,'');
    const account=store.state.accounts[0];
    store.saveAccount({...account,proxy:{...account.proxy,server:'http://127.0.0.1:8181'}});
    assert.equal(store.state.accounts[0].proxy.passwordEncrypted,'');
    const duplicate=structuredClone(exported);duplicate.accounts.push(duplicate.accounts[0]);
    const invalidFile=path.join(dir,'duplicate-fixture.json');fs.writeFileSync(invalidFile,JSON.stringify(duplicate));
    assert.throws(()=>new Store(invalidFile),/ID/);
    assert.equal(typeof store.import,'undefined');assert.equal(typeof store.normalizeImport,'undefined');
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('损坏的磁盘配置不会被覆盖',()=>{
  const dir=temporary();
  try {
    const file=path.join(dir,'state.json');fs.writeFileSync(file,'{broken');
    assert.throws(()=>new Store(file),/已保留原文件/);
    assert.equal(fs.readFileSync(file,'utf8'),'{broken');
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('数量边界不会保存成下次无法读取的状态',()=>{
  const dir=temporary();
  try {
    const store=new Store(path.join(dir,'state.json'));
    store.state.groups=[{id:'default',name:'默认分组'},...Array.from({length:199},(_,i)=>({id:'group-'+i,name:'分组'+i}))];
    assert.throws(()=>store.mutate('saveGroup',{name:'超限组'}),/上限/);
    store.state.quickReplies=Array.from({length:2000},(_,i)=>({id:'reply-'+i,title:'回复'+i,text:'x',group:'常用'}));
    assert.throws(()=>store.mutate('saveQuickReply',{title:'超限',text:'x',group:'常用'}),/上限/);
    store.commit(store.state);
    assert.equal(new Store(store.file).state.groups.length,200);
    const exported=store.export();exported.groups=Array.from({length:200},(_,i)=>({id:'stored-'+i,name:'分组'+i}));
    const invalidFile=path.join(dir,'oversized-fixture.json');fs.writeFileSync(invalidFile,JSON.stringify(exported));
    assert.throws(()=>new Store(invalidFile),/数量超限/);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('超过旧5MB门槛的合法配置可安全导出和重启读取',()=>{
  const dir=temporary();
  try {
    const store=new Store(path.join(dir,'source.json'));
    store.state.quickReplies=Array.from({length:260},(_,i)=>({id:'large-'+i,title:'话术'+i,text:'x'.repeat(20000),group:'常用'}));
    store.commit(store.state);
    const exported=store.export(),bytes=Buffer.byteLength(JSON.stringify(exported),'utf8');
    assert.ok(bytes>5_000_000&&bytes<MAX_CONFIG_BYTES);
    const reloaded=new Store(store.file);
    assert.equal(reloaded.state.quickReplies.length,260);
    assert.equal(reloaded.state.quickReplies[259].text,'x'.repeat(20000));
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('Google与用户远程API配置保留，不限制为本机地址',()=>{
  const dir=temporary();
  try {
    const store=new Store(path.join(dir,'state.json'));
    store.saveSettings({translation:{provider:'google'},ai:{endpoint:'https://api.example.test/v1',model:'user-model'}});
    assert.equal(new Store(store.file).state.settings.translation.provider,'google');
    assert.equal(store.state.settings.ai.endpoint,'https://api.example.test/v1');
    store.saveSettings({translation:{provider:'openai',endpoint:'https://translate.example.test/v1',model:'user-model'}});
    assert.equal(store.state.settings.translation.endpoint,'https://translate.example.test/v1');
    assert.equal(store.state.settings.translation.provider,'openai');
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('真实 HTTP 协议请求、错误传播与无配置状态',async()=>{
  const requests=[];
  const server=http.createServer((req,res)=>{
    let body='';req.on('data',data=>body+=data);
    req.on('end',()=>{
      const parsed=JSON.parse(body);requests.push({url:req.url,body:parsed,auth:req.headers.authorization});
      res.setHeader('Content-Type','application/json');
      if(req.url==='/translate') res.end(JSON.stringify({translatedText:'测试译文'}));
      else if(req.url==='/v1/chat/completions') res.end(JSON.stringify({choices:[{message:{content:'测试回答'}}]}));
      else {res.statusCode=503;res.end('{}');}
    });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const endpoint='http://127.0.0.1:'+server.address().port;
  try {
    const result=await translate({provider:'libretranslate',endpoint,apiKeyEncrypted:'test-key'},{text:'hello',from:'en',to:'zh'});
    assert.equal(result.text,'测试译文');assert.equal(requests[0].body.api_key,'test-key');
    assert.equal(requests[0].body.q,'hello');
    const ai=await askAI({endpoint:endpoint+'/v1',model:'test',apiKeyEncrypted:'test-key'},[{role:'user',content:'Hi'}]);
    assert.equal(ai.text,'测试回答');assert.equal(requests[1].auth,'Bearer test-key');
    assert.equal(requests[1].body.model,'test');assert.equal(requests[1].body.stream,false);
    assert.equal(completionURL(endpoint+'/v1/chat/completions'),endpoint+'/v1/chat/completions');
    await assert.rejects(()=>translate({provider:'none'},{text:'hello'}),/配置/);
    await assert.rejects(()=>askAI({endpoint:'',model:''},[{role:'user',content:'Hi'}]),/配置/);
    await assert.rejects(()=>translate({provider:'libretranslate',endpoint:endpoint+'/bad'},{text:'Hi'}),/503/);
  } finally {await new Promise(resolve=>server.close(resolve));}
});

test('Google网页翻译固定端点、语言与分段，不携带服务密钥',async()=>{
  const calls=[];
  const fetcher=async(url,options)=>{
    calls.push({url:new URL(url),options});
    return Response.json([[['译文','original']]]);
  };
  const result=await translate({provider:'google',apiKeyEncrypted:'unused-secret'},{text:'Hello world',from:'en',to:'zh'},()=>{throw new Error('Google不应解密API Key');},fetcher);
  assert.equal(result.text,'译文');
  assert.equal(calls[0].url.origin,'https://translate.googleapis.com');
  assert.equal(calls[0].url.searchParams.get('q'),'Hello world');
  assert.equal(calls[0].url.searchParams.get('tl'),'zh-CN');
  assert.equal(calls[0].options.headers.Authorization,undefined);
  calls.length=0;
  await translate({provider:'google'},{text:'😀'.repeat(1000),from:'auto',to:'en'},String,fetcher);
  assert.ok(calls.length>1);
  assert.equal(calls.map(c=>c.url.searchParams.get('q')).join(''),'😀'.repeat(1000));
  await assert.rejects(()=>translate({provider:'google'},{text:'hi',to:'auto'},String,fetcher),/语言代码/);
});

for(const [reason,message]of [['length',/截断/],['content_filter',/过滤/],['tool_calls',/工具调用/],['function_call',/工具调用/]])test('OpenAI翻译不把 '+reason+' 部分响应作为成功译文',async()=>{
  await assert.rejects(translate({provider:'openai',endpoint:'https://public.invalid/v1',model:'public'},{text:'Public source',from:'en',to:'zh'},String,async()=>Response.json({choices:[{finish_reason:reason,message:{content:'Public partial text'}}]})),message);
});
for(const provider of ['google','libretranslate','openai'])test(provider+' JSON响应按字节及时截断，超过限额即取消而非完整缓冲',async()=>{
  let bytes=0,cancelled=false,eof=false;
  const response=new Response(new ReadableStream({pull(controller){if(bytes<8*1024*1024){bytes+=65536;controller.enqueue(new Uint8Array(65536).fill(32));}else{eof=true;controller.close();}},cancel(){cancelled=true;}},{highWaterMark:0}),{headers:{'content-type':'application/json','content-length':'1'}});
  await assert.rejects(translate({provider,endpoint:'https://public.invalid/v1',model:'public'},{text:'Public source',from:'en',to:'zh'},String,async()=>response),/响应过大/);
  assert.ok(bytes<8*1024*1024);assert.equal(cancelled,true);assert.equal(eof,false);
});
