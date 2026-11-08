'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {Store}=require('../src/core.cjs');
const output=path.resolve(__dirname,'../output/tests/translation-upgrade');fs.mkdirSync(output,{recursive:true});
const marker='_translationDirectionsVersion',directions=value=>[value.incoming,value.outgoing];
const hash=value=>createHash('sha256').update(value).digest('hex');
const patches={language:{to:'en',provider:'google'},incomingOn:{incoming:true},outgoingOn:{outgoing:true},incomingOff:{incoming:false},outgoingOff:{outgoing:false},bothOff:{incoming:false,outgoing:false},bothOn:{incoming:true,outgoing:true},incomingOnly:{incoming:true,outgoing:false},outgoingOnly:{incoming:false,outgoing:true}};
function fixture(){
  const directory=fs.mkdtempSync(path.join(output,'case-')),file=path.join(directory,'state.json'),store=new Store(file,value=>'fixture-encrypted:'+value);
  for(const [index,[incoming,outgoing]]of [[false,false],[false,true],[true,false],[true,true]].entries())store.saveAccount({platform:['whatsapp','whatsapp-pure','telegram-k','telegram-z'][index],name:'public fixture '+index,translation:{incoming,outgoing,prohibitChinese:index%2===0,from:'en',to:'zh',outgoingTo:'ja',provider:'google',model:'public-model',group:true}});
  for(const account of store.state.accounts)account.chatSettings=Object.fromEntries(Object.entries(patches).map(([id,translation])=>[id,{kind:'private',translation:{...translation,group:false}}]));
  store.saveAccount({id:store.state.accounts[0].id,proxy:{enabled:true,server:'http://127.0.0.1:1234',username:'public-user',password:'public-password'}});
  store.saveSettings({translation:{provider:'openai',endpoint:'https://public.invalid/v1',model:'public-model',apiKey:'public-key'},ai:{endpoint:'https://public.invalid/ai/v1',model:'public-ai-model',apiKey:'public-ai-key'},pauseTransFromSelf:false});
  const legacy=JSON.parse(fs.readFileSync(file,'utf8'));delete legacy[marker];
  const bytes=JSON.stringify(legacy,null,2);fs.writeFileSync(file,bytes);
  return{directory,file,legacy,bytes};
}
function clean(fixture,run){try{return run(fixture);}finally{fs.rmSync(fixture.directory,{recursive:true,force:true});}}
function withoutPrivate(value){const copy=structuredClone(value);delete copy[marker];delete copy._storeCommitId;return copy;}

test('旧盘方向按OR一次升级：账号与每对象旧有效mixed开启，旧有效双关保留，其他字段及原件备份不变',()=>clean(fixture(),({directory,file,legacy,bytes})=>{
  const session=path.join(directory,'browser-data',legacy.accounts[0].id);fs.mkdirSync(session,{recursive:true});fs.writeFileSync(path.join(session,'sentinel'),'public fixture login directory sentinel');
  const expected=withoutPrivate(legacy);
  for(const account of expected.accounts){
    const original={...account.translation},enabled=original.incoming||original.outgoing;account.translation.incoming=enabled;account.translation.outgoing=enabled;
    for(const setting of Object.values(account.chatSettings)){
      const patch=setting.translation;if(!Object.hasOwn(patch,'incoming')&&!Object.hasOwn(patch,'outgoing'))continue;
      const effective={...original,...patch},enabled=effective.incoming||effective.outgoing;patch.incoming=enabled;patch.outgoing=enabled;
    }
  }
  const loaded=new Store(file),saved=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.deepEqual(withoutPrivate(saved),expected);assert.equal(saved[marker],1);assert.equal(fs.readFileSync(file+'.bak','utf8'),bytes);
  assert.deepEqual(directions(loaded.state.accounts[0].translation),[false,false]);
  for(const account of loaded.state.accounts.slice(1))assert.deepEqual(directions(account.translation),[true,true]);
  // These sparse patches disabled the only active old direction: do not turn them on using the migrated parent.
  assert.deepEqual(directions(loaded.state.accounts[2].chatSettings.incomingOff.translation),[false,false]);
  assert.deepEqual(directions(loaded.state.accounts[1].chatSettings.outgoingOff.translation),[false,false]);
  assert.deepEqual(directions(loaded.state.accounts[3].chatSettings.incomingOff.translation),[true,true]);
  assert.deepEqual(directions(loaded.state.accounts[0].chatSettings.outgoingOn.translation),[true,true]);
  for(const account of loaded.state.accounts){assert.equal(Object.hasOwn(account.chatSettings.language.translation,'incoming'),false);assert.equal(Object.hasOwn(account.chatSettings.language.translation,'outgoing'),false);}
  assert.equal(fs.readFileSync(path.join(session,'sentinel'),'utf8'),'public fixture login directory sentinel');
  for(const value of [loaded.state,loaded.public(),loaded.export()])assert.equal(Object.hasOwn(value,marker),false,'迁移标记不进入公开/业务状态');
}));

test('升级先恢复旧bytes对应导航，并随新快照保存；二次启动不再写盘或覆盖备份',()=>clean(fixture(),({file,legacy,bytes})=>{
  const chosen=legacy.accounts[0],memory={...legacy.currentByPlatform,[chosen.platform]:chosen.id},navigation={version:1,baseStateSha256:hash(bytes),selectedId:chosen.id,currentPlatform:chosen.platform,currentByPlatform:memory};
  fs.writeFileSync(file+'.navigation.json',JSON.stringify(navigation));
  const loaded=new Store(file);assert.equal(loaded.state.selectedId,chosen.id);assert.equal(loaded.state.currentPlatform,chosen.platform);assert.deepEqual(loaded.state.currentByPlatform,memory);
  const saved=fs.readFileSync(file,'utf8'),backup=fs.readFileSync(file+'.bak','utf8'),overlay=fs.readFileSync(file+'.navigation.json','utf8');
  assert.equal(JSON.parse(saved).selectedId,chosen.id);assert.notEqual(hash(saved),navigation.baseStateSha256);
  const originalWrite=fs.writeFileSync,originalCopy=fs.copyFileSync,originalRename=fs.renameSync;
  try{
    fs.writeFileSync=()=>{throw new Error('二次启动不得写盘');};fs.copyFileSync=()=>{throw new Error('二次启动不得覆盖备份');};fs.renameSync=()=>{throw new Error('二次启动不得替换文件');};
    const again=new Store(file);assert.equal(again.state.selectedId,chosen.id);assert.deepEqual(again.state,loaded.state);
  }finally{fs.writeFileSync=originalWrite;fs.copyFileSync=originalCopy;fs.renameSync=originalRename;}
  assert.equal(fs.readFileSync(file,'utf8'),saved);assert.equal(fs.readFileSync(file+'.bak','utf8'),backup);assert.equal(fs.readFileSync(file+'.navigation.json','utf8'),overlay);
}));

test('新配置和已升级配置保留显式单向保存契约，不在translationConfig或每次load强制OR',()=>clean(fixture(),({file})=>{
  const store=new Store(file),id=store.state.accounts[0].id;
  store.saveAccount({id,translation:{incoming:true,outgoing:false}});store.saveConversationTranslation({accountId:id,conversationId:'public-peer',translation:{incoming:false,outgoing:true}});
  const raw=JSON.parse(fs.readFileSync(file,'utf8'));assert.equal(raw[marker],1);
  const again=new Store(file);assert.deepEqual(directions(again.state.accounts[0].translation),[true,false]);assert.deepEqual(directions(again.state.accounts[0].chatSettings['public-peer'].translation),[false,true]);
  const freshFile=path.join(path.dirname(file),'fresh.json'),fresh=new Store(freshFile);fresh.saveAccount({platform:'demo',translation:{incoming:false,outgoing:true}});
  assert.equal(JSON.parse(fs.readFileSync(freshFile,'utf8'))[marker],1);assert.deepEqual(directions(new Store(freshFile).state.accounts[0].translation),[false,true]);
}));

test('旧盘没有方向变化时不机械写盘；下次显式保存带上迁移标记',()=>clean(fixture(),({file,legacy})=>{
  for(const account of legacy.accounts){account.translation.incoming=false;account.translation.outgoing=false;account.chatSettings={language:{kind:'private',translation:{to:'en'}},disabled:{kind:'private',translation:{incoming:false,outgoing:false}}};}
  const bytes=JSON.stringify(legacy);fs.writeFileSync(file,bytes);const oldBackup=fs.readFileSync(file+'.bak','utf8');
  const loaded=new Store(file);assert.equal(fs.readFileSync(file,'utf8'),bytes);assert.equal(fs.readFileSync(file+'.bak','utf8'),oldBackup);
  loaded.saveAccount({id:loaded.state.accounts[0].id,name:'explicit edit'});assert.equal(JSON.parse(fs.readFileSync(file,'utf8'))[marker],1);
}));

test('升级write/backup/rename失败明确报错且保留原配置，恢复后下次启动可重新升级',()=>{
  for(const stage of ['write','backup','rename'])clean(fixture(),({file,bytes})=>{
    const originals={write:fs.writeFileSync,copy:fs.copyFileSync,rename:fs.renameSync},problem=Object.assign(new Error('public fixture '+stage+' failure'),{code:'EIO'});
    try{
      if(stage==='write')fs.writeFileSync=(target,...args)=>{if(target===file+'.tmp')throw problem;return originals.write(target,...args);};
      if(stage==='backup')fs.copyFileSync=(source,...args)=>{if(source===file)throw problem;return originals.copy(source,...args);};
      if(stage==='rename')fs.renameSync=(source,target)=>{if(target===file)throw problem;return originals.rename(source,target);};
      assert.throws(()=>new Store(file),error=>/升级.*已保留原文件/.test(error.message)&&error.message.includes(problem.message));
    }finally{fs.writeFileSync=originals.write;fs.copyFileSync=originals.copy;fs.renameSync=originals.rename;}
    assert.equal(fs.readFileSync(file,'utf8'),bytes,stage);
    const recovered=new Store(file);assert.deepEqual(directions(recovered.state.accounts[1].translation),[true,true]);assert.equal(JSON.parse(fs.readFileSync(file,'utf8'))[marker],1);
  });
});

test('无效旧配置或未知迁移版本在任何升级写盘前报错并保留原件',()=>clean(fixture(),({file,legacy})=>{
  for(const patch of [{[marker]:0},{[marker]:2},{[marker]:'1'},{accounts:legacy.accounts.map((account,index)=>index?account:{...account,translation:{...account.translation,incoming:'true'}})}]){
    const bytes=JSON.stringify({...legacy,...patch}),backup=fs.readFileSync(file+'.bak','utf8');fs.writeFileSync(file,bytes);
    assert.throws(()=>new Store(file),/已保留原文件/);assert.equal(fs.readFileSync(file,'utf8'),bytes);assert.equal(fs.readFileSync(file+'.bak','utf8'),backup);
  }
}));
