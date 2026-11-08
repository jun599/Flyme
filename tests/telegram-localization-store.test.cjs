'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {Store}=require('../src/core.cjs');
function setup(t){const base=path.resolve(__dirname,'../output');fs.mkdirSync(base,{recursive:true});const directory=fs.mkdtempSync(path.join(base,'tg-language-store-'));t.after(()=>{assert.equal(path.dirname(directory),base);fs.rmSync(directory,{recursive:true,force:true});});const file=path.join(directory,'state.json');return {file,store:new Store(file)};}

test('默认关闭不创建汉化标识，开启与关闭在同一配置提交中递增且跨重启保留',t=>{
  const {file,store}=setup(t);assert.equal(store.getTelegramLocalizationIntent(),null);assert.equal(fs.existsSync(file),false);
  store.saveSettings({tgChinese:true});const first=store.getTelegramLocalizationIntent();assert.match(first.id,/^[\da-f-]{36}$/);assert.equal(first.revision,1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')).telegramLocalizationIntent,first);assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).settings.tgChinese,true);
  store.saveSettings({tgChinese:true});assert.deepEqual(store.getTelegramLocalizationIntent(),first);
  const restored=new Store(file);restored.saveSettings({tgChinese:false});assert.deepEqual(restored.getTelegramLocalizationIntent(),{id:first.id,revision:2,managed:[]});
  restored.saveSettings({tgChinese:true});assert.deepEqual(new Store(file).getTelegramLocalizationIntent(),{id:first.id,revision:3,managed:[]});
});

test('汉化意图不向桌面公开状态或配置导出暴露，无关设置保存不重建标识',t=>{
  const {store}=setup(t);store.saveSettings({tgChinese:true});const intent=store.getTelegramLocalizationIntent();
  assert.equal(Object.hasOwn(store.public(),'telegramLocalizationIntent'),false);assert.equal(Object.hasOwn(store.export(),'telegramLocalizationIntent'),false);
  store.saveSettings({historyTranslation:true});store.saveAccount({platform:'demo',name:'Public language fixture'});assert.deepEqual(store.getTelegramLocalizationIntent(),intent);
});

test('旧版已开启的配置只在确保语言意图时迁移；普通读盘不会覆盖原件',t=>{
  const {file,store}=setup(t);const old=structuredClone(store.state);old.settings.tgChinese=true;fs.writeFileSync(file,JSON.stringify(old));const before=fs.readFileSync(file);
  const migrated=new Store(file);assert.deepEqual(fs.readFileSync(file),before);assert.equal(migrated.state.telegramLocalizationIntent,undefined);
  const intent=migrated.getTelegramLocalizationIntent();assert.equal(intent.revision,1);assert.equal(new Store(file).getTelegramLocalizationIntent().id,intent.id);
});

test('配置替换失败不持久化半个开关或新意图，后续重试从原版本生成',t=>{
  const {file,store}=setup(t);store.saveSettings({tgChinese:true});const intent=store.getTelegramLocalizationIntent(),before=fs.readFileSync(file),original=store.state,nativeRename=fs.renameSync;
  const error=Object.assign(new Error('Public fixture replace failure'),{code:'EIO'});
  try{fs.renameSync=(source,target)=>{if(target===file)throw error;return nativeRename(source,target);};assert.throws(()=>store.saveSettings({tgChinese:false}),value=>value===error);}finally{fs.renameSync=nativeRename;}
  assert.equal(store.state,original);assert.equal(store.state.settings.tgChinese,true);assert.deepEqual(store.getTelegramLocalizationIntent(),intent);assert.deepEqual(fs.readFileSync(file),before);
  store.saveSettings({tgChinese:false});assert.equal(store.getTelegramLocalizationIntent().revision,2);
});

test('损坏的汉化意图保留配置原件并明确拒绝；版本溢出不改开关',t=>{
  const {file,store}=setup(t);store.saveSettings({tgChinese:true});const value=JSON.parse(fs.readFileSync(file,'utf8'));
  for(const bad of [{id:'invalid',revision:1},{id:value.telegramLocalizationIntent.id,revision:0},{...value.telegramLocalizationIntent,extra:true}]){fs.writeFileSync(file,JSON.stringify({...value,telegramLocalizationIntent:bad}));const before=fs.readFileSync(file);assert.throws(()=>new Store(file),/保留原文件/);assert.deepEqual(fs.readFileSync(file),before);}
  fs.writeFileSync(file,JSON.stringify({...value,telegramLocalizationIntent:{...value.telegramLocalizationIntent,revision:Number.MAX_SAFE_INTEGER}}));const restored=new Store(file),before=fs.readFileSync(file);assert.throws(()=>restored.saveSettings({tgChinese:false}),/上限/);assert.equal(restored.state.settings.tgChinese,true);assert.deepEqual(fs.readFileSync(file),before);
});

test('先落盘接管声明才给首次bootstrap；重启或标记丢失不重复授予，删除账号回收声明',t=>{
  const {file,store}=setup(t);store.saveSettings({tgChinese:true});store.saveAccount({platform:'telegram-k',name:'Public language partition'});const id=store.state.selectedId;
  const claim=store.claimTelegramLocalizationAccount(id);assert.equal(claim.bootstrap,true);assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')).telegramLocalizationIntent.managed,[id]);
  assert.equal(store.claimTelegramLocalizationAccount(id).bootstrap,false);const restored=new Store(file);assert.equal(restored.claimTelegramLocalizationAccount(id).bootstrap,false);
  restored.saveSettings({tgChinese:false});restored.saveSettings({tgChinese:true});assert.equal(restored.claimTelegramLocalizationAccount(id).bootstrap,false);
  restored.mutate('deleteAccount',{id});assert.deepEqual(restored.getTelegramLocalizationIntent().managed,[]);
});

test('接管声明保存失败不返回bootstrap，失败与非TGK账号不改声明',t=>{
  const {file,store}=setup(t);store.saveSettings({tgChinese:true});store.saveAccount({platform:'telegram-k',name:'Public partition'});const id=store.state.selectedId,before=fs.readFileSync(file),nativeRename=fs.renameSync,error=Object.assign(new Error('public claim failure'),{code:'EIO'});
  try{fs.renameSync=(source,target)=>{if(target===file)throw error;return nativeRename(source,target);};assert.throws(()=>store.claimTelegramLocalizationAccount(id),value=>value===error);}finally{fs.renameSync=nativeRename;}
  assert.deepEqual(store.getTelegramLocalizationIntent().managed,[]);assert.deepEqual(fs.readFileSync(file),before);assert.equal(store.claimTelegramLocalizationAccount(id).bootstrap,true);
  store.saveAccount({platform:'demo',name:'Other platform'});assert.throws(()=>store.claimTelegramLocalizationAccount(store.state.selectedId),/TG K/);assert.deepEqual(store.getTelegramLocalizationIntent().managed,[id]);
});
