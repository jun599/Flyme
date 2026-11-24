'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {test}=require('node:test');
const {randomUUID}=require('node:crypto');
const {Store}=require('../src/core.cjs');
const {EnvironmentTemplates}=require('../src/environment-templates.cjs');
const {PROFILE_MARKER,verifyProfileMarker,learnProfileMarker,writeProfileMarker,confirmedProfileLogin}=require('../src/profile-continuity.cjs');

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'flyme-profile-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}
test('a known profile cannot open after deletion, replacement or unreadable marker, and original restoration unlocks it',t=>{
  const root=fixture(t),directory=path.join(root,'profile'),expected=randomUUID();
  function blocked(){assert.throws(()=>verifyProfileMarker(directory,expected),{code:'PROFILE_CONTINUITY_FAILED'});}
  blocked();assert.equal(fs.existsSync(directory),false);
  fs.mkdirSync(directory);blocked();assert.deepEqual(fs.readdirSync(directory),[]);
  writeProfileMarker(directory,randomUUID());blocked();
  const marker=path.join(directory,PROFILE_MARKER);
  fs.unlinkSync(marker);fs.mkdirSync(marker);blocked();fs.rmdirSync(marker);
  writeProfileMarker(directory,expected);verifyProfileMarker(directory,expected);
  const denied=t.mock.method(fs,'opendirSync',()=>{throw Object.assign(new Error('denied'),{code:'EACCES'});});
  blocked();denied.mock.restore();verifyProfileMarker(directory,expected);
});
test('legacy accounts learn once on verified native evidence and keep their private marker across edits and cold reopen',t=>{
  const root=fixture(t),stateFile=path.join(root,'state.json'),store=new Store(stateFile);
  store.saveAccount({platform:'telegram-z',name:'A'});let account=store.state.accounts[0];
  assert.equal(account.profileMarker,undefined);
  assert.equal(confirmedProfileLogin(account.platform,{telegramActivity:{state:'waiting'}}),false);
  for(const platform of ['telegram-z','telegram-k'])assert.equal(confirmedProfileLogin(platform,{telegramActivity:{state:'ready'}}),true);
  for(const platform of ['whatsapp','whatsapp-pure']){
    assert.equal(confirmedProfileLogin(platform,{pageState:{pageReady:true,pageReadySource:'document'}}),false);
    assert.equal(confirmedProfileLogin(platform,{waActivity:{connection:{source:'platform-native',state:'connected',nativeState:'CONNECTED'}}}),true);
  }
  const value=learnProfileMarker(root);assert.equal(learnProfileMarker(root),value);
  store.rememberProfileMarker(account.id,value);
  store.saveAccount({id:account.id,name:'edited',profileMarker:randomUUID()});
  account=new Store(stateFile).state.accounts[0];assert.equal(account.profileMarker,value);
  assert.equal(store.public().accounts[0].profileMarker,undefined);
});
test('cold environment templates retain the target marker across a cross-account apply, including interrupted install',t=>{
  const root=fixture(t),sourceId='source',targetId='target',targetMarker=randomUUID(),accounts=[sourceId,targetId].map(id=>({id,platform:'whatsapp'}));
  let interrupt=false;
  const env=new EnvironmentTemplates({dataDir:root,prepareAppliedProfile:(id,directory)=>{assert.equal(id,targetId);writeProfileMarker(directory,targetMarker);},testFaultHook:point=>interrupt&&point==='after-install'?'interrupt':undefined});
  for(const account of accounts){const dir=env.partition(account.id);fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'fixture'),account.id);writeProfileMarker(dir,account.id===targetId?targetMarker:randomUUID());}
  const versions={electron:'40.0.0',chrome:'144.0.0'},options={accounts,versions,coldBoundary:true};
  const save=env.requestSave({accountId:sourceId,name:'saved'},accounts,versions);
  assert.equal(env.runPending(options).results[0].status,'complete');
  assert.equal(env.manifest(save.templateId).files.some(item=>item.path===PROFILE_MARKER),false);
  env.requestApply({accountId:targetId,templateId:save.templateId},accounts,versions);
  interrupt=true;assert.throws(()=>env.runPending(options));interrupt=false;
  assert.equal(env.runPending(options).results[0].status,'complete');
  verifyProfileMarker(env.partition(targetId),targetMarker);
  assert.equal(fs.readFileSync(path.join(env.partition(targetId),'fixture'),'utf8'),sourceId);
});
