'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {Store}=require('../src/core.cjs');
const output=process.env.FREE_CORE_TEST_OUTPUT||path.resolve(__dirname,'../output/tests/store-navigation');fs.mkdirSync(output,{recursive:true});
const sha=value=>crypto.createHash('sha256').update(value).digest('hex'),disk=file=>fs.readFileSync(file),navigation=store=>({selectedId:store.state.selectedId,currentPlatform:store.state.currentPlatform,currentByPlatform:store.state.currentByPlatform});
function fixture(){const folder=fs.mkdtempSync(path.join(output,'case-')),store=new Store(path.join(folder,'state.json'),value=>'fixture:'+value);for(const [platform,name]of [['whatsapp','Public A'],['whatsapp','Public B'],['telegram-k','Public T']])store.saveAccount({platform,name});return{folder,store,ids:store.state.accounts.map(account=>account.id)};}
function failure(code='EIO'){const error=new Error('public synthetic filesystem failure');error.code=code;return error;}
function intercept(operation,run){const original={write:fs.writeFileSync,rename:fs.renameSync,wait:Atomics.wait};try{operation(original);return run();}finally{fs.writeFileSync=original.write;fs.renameSync=original.rename;Atomics.wait=original.wait;}}
function deferred(){let resolve;const promise=new Promise(done=>{resolve=done;});return{promise,resolve};}
async function interceptAsync(operation,run){const original={stat:fs.promises.stat,write:fs.promises.writeFile,rename:fs.promises.rename};try{operation(original);return await run();}finally{fs.promises.stat=original.stat;fs.promises.writeFile=original.write;fs.promises.rename=original.rename;}}

test('navigation alone leaves full configuration/backups untouched and restores latest platform memory',()=>{
  const {store,ids:[a,b,tg]}=fixture(),configuration=disk(store.file),backup=disk(store.file+'.bak'),old=store.state,accounts=old.accounts,orders=old.horizontalOrder;
  const first=store.mutate('selectAccount',{id:a});assert.equal(first.selectedId,a);assert.notEqual(first.accounts,store.state.accounts);assert.equal(store.state.accounts,accounts);assert.equal(store.state.horizontalOrder,orders);assert.deepEqual(old.currentByPlatform,{whatsapp:b,'telegram-k':tg});
  store.mutate('selectPlatform',{platform:'telegram-k'});assert.equal(store.state.selectedId,tg);store.mutate('selectPlatform',{platform:'whatsapp'});assert.equal(store.state.selectedId,a);
  for(let index=0;index<60;index++)store.mutate('selectAccount',{id:index%2?a:b});
  assert.deepEqual(disk(store.file),configuration);assert.deepEqual(disk(store.file+'.bak'),backup);
  const saved=JSON.parse(disk(store.navigationFile));assert.equal(saved.baseStateSha256,sha(configuration));assert.ok(disk(store.navigationFile).length<4096);assert.deepEqual(navigation(new Store(store.file)),navigation(store));
  assert.equal(store.state.accounts,accounts);assert.equal(store.state.horizontalOrder,orders);assert.equal(old.selectedId,tg);assert.deepEqual(old.currentByPlatform,{whatsapp:b,'telegram-k':tg});
});

test('public projection keeps deep-copy isolation and removes private history, intent and credentials',()=>{
  const {store,ids:[a]}=fixture();store.saveAccount({id:a,proxy:{enabled:true,server:'http://127.0.0.1:1234',username:'public-user',password:'public-secret'}});store.saveSettings({translation:{provider:'openai',endpoint:'https://public.invalid/v1',model:'public-model',apiKey:'public-key'},tgChinese:true});store.getTelegramLocalizationIntent();store.mutate('saveAIHistory',{messages:[{role:'user',content:'公开合成历史'}]});
  const history=store.state.aiHistory,intent=store.state.telegramLocalizationIntent,result=store.public();assert.equal(Object.hasOwn(result,'aiHistory'),false);assert.equal(Object.hasOwn(result,'telegramLocalizationIntent'),false);assert.equal(result.accounts[0].proxy.passwordEncrypted,undefined);assert.equal(result.accounts[0].proxy.hasPassword,true);assert.equal(result.settings.translation.apiKeyEncrypted,undefined);assert.equal(result.settings.translation.hasApiKey,true);
  result.accounts[0].name='External mutation';result.settings.translation.model='External model';result.currentByPlatform.whatsapp='External id';assert.notEqual(store.state.accounts[0].name,'External mutation');assert.equal(store.state.settings.translation.model,'public-model');assert.notEqual(store.state.currentByPlatform.whatsapp,'External id');assert.equal(store.state.aiHistory,history);assert.equal(store.state.telegramLocalizationIntent,intent);
});

test('navigation write and atomic replace failures retain previous disk, state identity and shared orders',()=>{
  for(const stage of ['write','rename']){
    const {store,ids:[a,b]}=fixture();store.mutate('selectAccount',{id:a});const state=store.state,before=structuredClone(state),configuration=disk(store.file),backup=disk(store.file+'.bak'),saved=disk(store.navigationFile),problem=failure(stage==='rename'?'EPERM':'EIO');
    intercept(original=>{if(stage==='write')fs.writeFileSync=(file,...args)=>{if(file===store.navigationFile+'.tmp')throw problem;return original.write(file,...args);};else{fs.renameSync=(source,target)=>{if(target===store.navigationFile)throw problem;return original.rename(source,target);};Atomics.wait=()=> 'timed-out';}},()=>assert.throws(()=>store.mutate('selectAccount',{id:b}),error=>error===problem));
    assert.equal(store.state,state);assert.deepEqual(store.state,before);assert.deepEqual(disk(store.file),configuration);assert.deepEqual(disk(store.file+'.bak'),backup);assert.deepEqual(disk(store.navigationFile),saved);assert.deepEqual(navigation(new Store(store.file)),navigation(store));
    store.mutate('selectAccount',{id:b});assert.equal(new Store(store.file).state.selectedId,b);
  }
});

test('full write/rename failure keeps the valid navigation overlay and base hash; recovery still saves',()=>{
  for(const stage of ['write','rename']){
    const {store,ids:[a,b]}=fixture();store.mutate('selectAccount',{id:a});const state=store.state,base=store.stateSha256,configuration=disk(store.file),saved=disk(store.navigationFile),problem=failure(stage==='rename'?'EPERM':'EIO');
    intercept(original=>{if(stage==='write')fs.writeFileSync=(file,...args)=>{if(file===store.file+'.tmp')throw problem;return original.write(file,...args);};else{fs.renameSync=(source,target)=>{if(target===store.file)throw problem;return original.rename(source,target);};Atomics.wait=()=> 'timed-out';}},()=>assert.throws(()=>store.saveSettings({theme:'dark'}),error=>error===problem));
    assert.equal(store.state,state);assert.equal(store.stateSha256,base);assert.deepEqual(disk(store.file),configuration);assert.deepEqual(disk(store.navigationFile),saved);assert.equal(new Store(store.file).state.selectedId,a);assert.equal(new Store(store.file).state.settings.theme,'light');store.mutate('selectAccount',{id:b});assert.equal(new Store(store.file).state.selectedId,b);store.saveSettings({theme:'dark'});assert.equal(new Store(store.file).state.selectedId,b);assert.equal(new Store(store.file).state.settings.theme,'dark');
  }
});

test('full commit embeds current navigation and invalidates stale overlay without a second file mutation',()=>{
  const {store,ids:[a,b]}=fixture();store.mutate('selectAccount',{id:a});const oldOverlay=disk(store.navigationFile),oldBase=store.stateSha256;
  intercept(original=>{fs.writeFileSync=(file,...args)=>{assert.notEqual(file,store.navigationFile);assert.notEqual(file,store.navigationFile+'.tmp');return original.write(file,...args);};fs.renameSync=(source,target)=>{assert.notEqual(target,store.navigationFile);return original.rename(source,target);};},()=>store.saveSettings({theme:'dark'}));
  assert.notEqual(store.stateSha256,oldBase);assert.deepEqual(disk(store.navigationFile),oldOverlay);assert.equal(JSON.parse(disk(store.file)).selectedId,a);const stale=JSON.parse(oldOverlay);stale.selectedId=b;stale.currentByPlatform.whatsapp=b;fs.writeFileSync(store.navigationFile,JSON.stringify(stale));const restored=new Store(store.file);assert.equal(restored.state.selectedId,a);assert.equal(restored.state.settings.theme,'dark');assert.equal(JSON.parse(disk(store.navigationFile)).selectedId,b);
});

test('byte-equivalent business saves cannot revive an old navigation overlay through SHA-ABA',()=>{
  const folder=fs.mkdtempSync(path.join(output,'aba-')),store=new Store(path.join(folder,'state.json'));for(const name of ['Public A','Public B'])store.saveAccount({platform:'whatsapp',name});const [a,b]=store.state.accounts.map(account=>account.id),snapshot0=disk(store.file),raw0=JSON.parse(snapshot0);
  store.mutate('selectAccount',{id:a});const overlay=disk(store.navigationFile);store.saveAccount({id:b});const snapshot1=disk(store.file),raw1=JSON.parse(snapshot1);
  assert.notEqual(raw1._storeCommitId,raw0._storeCommitId);assert.notEqual(sha(snapshot1),sha(snapshot0));const {_storeCommitId:commit0,...business0}=raw0,{_storeCommitId:commit1,...business1}=raw1;assert.deepEqual(business1,business0);assert.deepEqual(disk(store.navigationFile),overlay);assert.equal(store.state.selectedId,b);assert.equal(new Store(store.file).state.selectedId,b);
  store.mutate('selectAccount',{id:a});store.saveSettings({theme:store.state.settings.theme});assert.equal(new Store(store.file).state.selectedId,a);assert.equal(Object.hasOwn(store.state,'_storeCommitId'),false);assert.equal(Object.hasOwn(store.public(),'_storeCommitId'),false);assert.equal(Object.hasOwn(store.export(),'_storeCommitId'),false);
});

test('legacy primary without private commit metadata remains readable; malformed metadata is preserved and rejected',()=>{
  const {store}=fixture(),legacy=JSON.parse(disk(store.file));delete legacy._storeCommitId;const original=JSON.stringify(legacy);fs.writeFileSync(store.file,original);const restored=new Store(store.file);assert.equal(fs.readFileSync(store.file,'utf8'),original);assert.equal(Object.hasOwn(restored.state,'_storeCommitId'),false);restored.saveSettings({theme:'dark'});assert.match(JSON.parse(disk(store.file))._storeCommitId,/^[0-9a-f-]{36}$/);
  for(const id of ['',null,7,'not-a-uuid']){const invalid=JSON.stringify({...legacy,_storeCommitId:id});fs.writeFileSync(store.file,invalid);assert.throws(()=>new Store(store.file),/提交标识无效/);assert.equal(fs.readFileSync(store.file,'utf8'),invalid);}
});

test('interleaved selection, settings, reply saves, suspend/resume and deletion retain one current state',()=>{
  const {store,ids:[a,b,tg]}=fixture();const restore=()=>assert.deepEqual(navigation(new Store(store.file)),navigation(store));
  store.mutate('selectAccount',{id:a});restore();store.saveSettings({theme:'dark'});restore();store.mutate('selectPlatform',{platform:'telegram-k'});restore();store.mutate('saveQuickReply',{title:'Public reply',text:'Public text'});restore();store.mutate('selectPlatform',{platform:'whatsapp'});assert.equal(store.state.selectedId,a);restore();store.mutate('suspendAccount',{id:a});restore();store.mutate('selectAccount',{id:a});assert.equal(store.state.accounts[0].isOff,true);restore();store.mutate('resumeAccount',{id:a});restore();
  store.mutate('selectAccount',{id:b});store.mutate('deleteAccounts',{ids:[a,b]});assert.equal(store.state.selectedId,tg);assert.deepEqual(store.state.currentByPlatform,{'telegram-k':tg});restore();assert.equal(new Store(store.file).state.quickReplies[0].text,'Public text');store.mutate('deleteAccount',{id:tg});assert.equal(store.state.selectedId,null);assert.equal(store.state.currentPlatform,null);restore();
});

test('backup restoration applies only the overlay bound to those exact snapshot bytes',()=>{
  const {store,ids:[a,b,tg]}=fixture();const snapshot0=disk(store.file);store.mutate('selectAccount',{id:a});const overlay0=disk(store.navigationFile);store.saveSettings({theme:'dark'});const snapshot1=disk(store.file);assert.deepEqual(disk(store.file+'.bak'),snapshot0);store.mutate('selectAccount',{id:b});const overlay1=disk(store.navigationFile);
  fs.writeFileSync(store.file,snapshot0);let restored=new Store(store.file);assert.equal(restored.state.selectedId,tg);assert.equal(restored.state.settings.theme,'light');assert.deepEqual(disk(store.navigationFile),overlay1);
  fs.writeFileSync(store.navigationFile,overlay0);restored=new Store(store.file);assert.equal(restored.state.selectedId,a);assert.deepEqual(disk(store.file),snapshot0);
  fs.writeFileSync(store.file,snapshot1);restored=new Store(store.file);assert.equal(restored.state.selectedId,a);assert.equal(restored.state.settings.theme,'dark');fs.writeFileSync(store.navigationFile,overlay1);assert.equal(new Store(store.file).state.selectedId,b);
});

test('corrupt, oversized, malformed or inconsistent navigation is rejected and preserved byte-for-byte',()=>{
  const {store,ids:[a,b]}=fixture();store.mutate('selectAccount',{id:a});const good=JSON.parse(disk(store.navigationFile)),configuration=disk(store.file),backup=disk(store.file+'.bak');
  const invalid=['{broken',' '.repeat(64*1024+1),JSON.stringify({...good,version:2}),JSON.stringify({...good,extra:true}),JSON.stringify({...good,selectedId:undefined}),JSON.stringify({...good,baseStateSha256:'bad'}),JSON.stringify({...good,selectedId:23}),JSON.stringify({...good,currentPlatform:'invalid-platform'}),JSON.stringify({...good,currentByPlatform:[]}),JSON.stringify({...good,currentByPlatform:{}}),JSON.stringify({...good,selectedId:'missing-account'}),JSON.stringify({...good,currentPlatform:'telegram-k'}),JSON.stringify({...good,currentByPlatform:{...good.currentByPlatform,whatsapp:b}})];
  for(const bytes of invalid){fs.writeFileSync(store.navigationFile,bytes);assert.throws(()=>new Store(store.file),/本地导航配置无法读取，已保留原文件/);assert.equal(fs.readFileSync(store.navigationFile,'utf8'),bytes);assert.deepEqual(disk(store.file),configuration);assert.deepEqual(disk(store.file+'.bak'),backup);}
  const stale={...good,baseStateSha256:'0'.repeat(64),selectedId:'stale-account',currentByPlatform:{whatsapp:'stale-account'}};fs.writeFileSync(store.navigationFile,JSON.stringify(stale));assert.equal(new Store(store.file).state.selectedId,JSON.parse(configuration).selectedId);
});

test('legacy absence, first empty selection and multiple Store filenames remain independent',()=>{
  const {folder,store,ids:[a]}=fixture(),configuration=disk(store.file);assert.equal(fs.existsSync(store.navigationFile),false);assert.deepEqual(navigation(new Store(store.file)),navigation(store));assert.deepEqual(disk(store.file),configuration);store.mutate('selectAccount',{id:a});
  const other=new Store(path.join(folder,'other.json'));other.mutate('selectPlatform',{platform:'whatsapp'});assert.equal(fs.existsSync(other.file),true);assert.equal(fs.existsSync(other.navigationFile),false);other.saveAccount({platform:'telegram-k',name:'Public independent'});other.mutate('selectAccount',{id:other.state.selectedId});assert.notEqual(other.navigationFile,store.navigationFile);assert.equal(new Store(store.file).state.selectedId,a);assert.equal(new Store(other.file).state.accounts.length,1);
});

test('invalid navigation inputs do not change memory or any persisted file',()=>{
  const {store}=fixture(),before=store.state,configuration=disk(store.file),backup=disk(store.file+'.bak');assert.throws(()=>store.mutate('selectAccount',{id:'missing'}),/不存在/);assert.throws(()=>store.mutate('selectPlatform',{platform:'not-a-platform'}),/有效平台/);assert.equal(store.state,before);assert.deepEqual(disk(store.file),configuration);assert.deepEqual(disk(store.file+'.bak'),backup);assert.equal(fs.existsSync(store.navigationFile),false);
});

test('missing or replaced primary configuration cannot report a successful navigation save',()=>{
  for(const replacement of ['missing','directory']){
    const {store,ids:[a]}=fixture(),before=store.state;fs.unlinkSync(store.file);if(replacement==='directory')fs.mkdirSync(store.file);
    assert.throws(()=>store.mutate('selectAccount',{id:a}));assert.equal(store.state,before);assert.equal(fs.existsSync(store.navigationFile),false);
  }
});

function holdWriter(store,{after=false}={}){
  const entered=deferred(),release=deferred(),original=store.navigationWriter.replace.bind(store.navigationWriter);let calls=0;
  store.navigationWriter.replace=async(...args)=>{if(++calls===1){if(after)await original(...args);entered.resolve();await release.promise;if(after)return;}return original(...args);};
  return{entered:entered.promise,release:release.resolve};
}
test('opening a different account while a native hide is pending supersedes the older selection',async()=>{
  const {store,ids:[a,b]}=fixture(),entered=deferred(),release=deferred();
  const stale=store.selectNavigationAsync('selectAccount',{id:a},()=>{entered.resolve();return release.promise;});
  await entered.promise;
  store.mutate('openAccount',{id:b});
  release.resolve();
  await assert.rejects(stale,error=>error.code==='NAVIGATION_STATE_CHANGED');
  assert.equal(store.state.selectedId,b);
  assert.equal(new Store(store.file).state.selectedId,b);
  await store.closeNavigation();
});
test('worker navigation serializes captured requests and leaves full files untouched',async()=>{
  const {store,ids:[a,b,tg]}=fixture(),configuration=disk(store.file),backup=disk(store.file+'.bak'),hold=holdWriter(store);
  const first=store.selectNavigationAsync('selectAccount',{id:a});await hold.entered;
  const input={id:b},second=store.selectNavigationAsync('selectAccount',input);input.id=tg;
  const platform={platform:'whatsapp'},third=store.selectNavigationAsync('selectPlatform',platform);platform.platform='telegram-k';
  assert.equal(store.state.selectedId,tg);assert.throws(()=>store.mutate('selectAccount',{id:b}),error=>error.code==='NAVIGATION_BUSY');hold.release();
  assert.equal((await first).selectedId,a);assert.equal((await second).selectedId,b);assert.equal((await third).selectedId,b);
  assert.equal(store.navigationWriter.sequence,2);assert.deepEqual(disk(store.file),configuration);assert.deepEqual(disk(store.file+'.bak'),backup);assert.deepEqual(navigation(new Store(store.file)),navigation(store));await store.closeNavigation();
});
test('worker method failure preserves state and overlay, and next explicit navigation recovers',async()=>{
  const {store,ids:[a,b]}=fixture();store.mutate('selectAccount',{id:a});const state=store.state,configuration=disk(store.file),overlay=disk(store.navigationFile),problem=failure(),original=store.navigationWriter.replace.bind(store.navigationWriter);let calls=0;
  store.navigationWriter.replace=(...args)=>++calls===1?Promise.reject(problem):original(...args);
  await assert.rejects(store.selectNavigationAsync('selectAccount',{id:b}),error=>error===problem);assert.equal(store.state,state);assert.deepEqual(disk(store.file),configuration);assert.deepEqual(disk(store.navigationFile),overlay);
  await store.selectNavigationAsync('selectAccount',{id:b});assert.equal(new Store(store.file).state.selectedId,b);await store.closeNavigation();
});
test('full commits before or after writer acknowledgment invalidate stale navigation including SHA-ABA',async()=>{
  for(const after of [false,true]){
    const {store,ids:[a]}=fixture(),hold=holdWriter(store,{after}),oldHash=store.stateSha256;
    const pending=store.selectNavigationAsync('selectAccount',{id:a});await hold.entered;
    store.saveSettings({theme:'dark'});store.saveSettings({theme:'light'});const state=store.state;assert.notEqual(store.stateSha256,oldHash);
    const rejected=assert.rejects(pending,error=>error.code==='NAVIGATION_STATE_CHANGED');hold.release();await rejected;
    assert.equal(store.state,state);assert.deepEqual(navigation(new Store(store.file)),navigation(store));await store.selectNavigationAsync('selectAccount',{id:a});assert.equal(new Store(store.file).state.selectedId,a);await store.closeNavigation();
  }
});
test('closing waits queued writer work and retains an early failure followed by later success',async()=>{
  const {store,ids:[a,b]}=fixture(),entered=deferred(),release=deferred(),problem=failure(),original=store.navigationWriter.replace.bind(store.navigationWriter);let calls=0,closed=false;
  store.navigationWriter.replace=async(...args)=>{if(++calls===1){entered.resolve();await release.promise;throw problem;}return original(...args);};
  const first=store.selectNavigationAsync('selectAccount',{id:a});await entered.promise;const second=store.selectNavigationAsync('selectAccount',{id:b}),closing=store.closeNavigation();assert.equal(store.closeNavigation(),closing);
  const rejected=assert.rejects(first,error=>error===problem),closeRejected=assert.rejects(closing,error=>error===problem).then(()=>{closed=true;});
  await assert.rejects(store.selectNavigationAsync('selectAccount',{id:a}),error=>error.code==='NAVIGATION_CLOSED');await new Promise(resolve=>setImmediate(resolve));assert.equal(closed,false);release.resolve();await rejected;assert.equal((await second).selectedId,b);await closeRejected;
  assert.equal(store.navigationWriter.worker,null);assert.equal(new Store(store.file).state.selectedId,b);assert.throws(()=>store.mutate('selectAccount',{id:a}),error=>error.code==='NAVIGATION_CLOSED');
});
test('queued worker navigation uses the latest full configuration after an earlier stale request',async()=>{
  const {store,ids:[a,b]}=fixture(),hold=holdWriter(store);
  const first=store.selectNavigationAsync('selectAccount',{id:a});await hold.entered;const second=store.selectNavigationAsync('selectAccount',{id:b});store.saveSettings({theme:'dark'});const state=store.state,base=store.stateSha256;
  const rejected=assert.rejects(first,error=>error.code==='NAVIGATION_STATE_CHANGED');hold.release();await rejected;await second;
  assert.equal(store.state.selectedId,b);assert.equal(store.state.accounts,state.accounts);assert.equal(store.state.settings,state.settings);assert.equal(store.stateSha256,base);assert.equal(new Store(store.file).state.settings.theme,'dark');await store.closeNavigation();
});
test('pending writer work yields to the event loop and publishes state only after acknowledgment',async()=>{
  const {store,ids:[a]}=fixture(),before=store.state,hold=holdWriter(store);let completed=false,heartbeat=false;
  const pending=store.selectNavigationAsync('selectAccount',{id:a}).then(value=>{completed=true;return value;});await hold.entered;
  setImmediate(()=>{heartbeat=true;});await new Promise(resolve=>setImmediate(resolve));assert.equal(heartbeat,true);assert.equal(completed,false);assert.equal(store.state,before);
  const closing=store.closeNavigation();hold.release();assert.equal((await pending).selectedId,a);await closing;assert.equal(new Store(store.file).state.selectedId,a);
});
test('worker navigation validates input and missing or replaced primary files without failed state publication',async()=>{
  const {store}=fixture(),before=store.state;
  await assert.rejects(store.selectNavigationAsync('invalid',{}),/导航操作无效/);await assert.rejects(store.selectNavigationAsync('selectAccount',{id:'missing'}),/不存在/);await assert.rejects(store.selectNavigationAsync('selectPlatform',{platform:'missing'}),/有效平台/);assert.equal(store.state,before);await store.closeNavigation();
  for(const replacement of ['missing','directory']){const {store,ids:[a]}=fixture(),state=store.state;fs.unlinkSync(store.file);if(replacement==='directory')fs.mkdirSync(store.file);await assert.rejects(store.selectNavigationAsync('selectAccount',{id:a}));assert.equal(store.state,state);assert.equal(fs.existsSync(store.navigationFile),false);await store.closeNavigation();}
});

test('relative Store filenames are resolved before entering the directory-confined writer',async()=>{
  const {store,ids:[a]}=fixture(),relative=new Store(path.relative(process.cwd(),store.file));
  await relative.selectNavigationAsync('selectAccount',{id:a});assert.equal(new Store(store.file).state.selectedId,a);await relative.closeNavigation();
});

