'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {renameFileSync}=require('../src/atomic-file.cjs');
const {Store}=require('../src/core.cjs');
const {ContactStore}=require('../src/contact-store.cjs');
const helper=fs.readFileSync(require.resolve('../src/atomic-file.cjs'),'utf8');
const base=path.resolve(__dirname,'../output/tests');fs.mkdirSync(base,{recursive:true});
function fixture(t){const directory=fs.mkdtempSync(path.join(base,'atomic-file-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));return directory;}
function controlled({platform='win32',rename=()=>undefined}={}){
  const calls=[],sleeps=[],module={exports:{}};
  // Inject capabilities only into this test realm. The real module exports one
  // fixed native function with no runtime retry/configuration options.
  vm.runInNewContext(helper,{module,process:{platform},require(name){assert.equal(name,'node:fs');return{renameSync(source,target){calls.push([source,target]);return rename(source,target);}};},Int32Array,SharedArrayBuffer,Atomics:{wait(cell,index,value,ms){assert.ok(cell instanceof Int32Array);assert.equal(index,0);assert.equal(value,0);sleeps.push(ms);return'timed-out';}}},{filename:'atomic-file.cjs'});
  return {rename:module.exports.renameFileSync,calls,sleeps,exports:module.exports};
}
const nativeError=code=>Object.assign(new Error('Public native rename failure'),{code});

test('原生rename成功只调用一次且不等待，生产模块仅导出固定native函数',()=>{
  const sentinel={},h=controlled({rename:()=>sentinel});assert.equal(h.rename('source.tmp','target.json'),sentinel);assert.deepEqual(h.calls,[['source.tmp','target.json']]);assert.deepEqual(h.sleeps,[]);
  assert.deepEqual(Object.keys(require('../src/atomic-file.cjs')),['renameFileSync']);assert.equal(renameFileSync.length,2);
});

test('Windows三类瞬时拒绝仅按20/40/80ms进行三次有限重试',()=>{
  for(const code of ['EPERM','EACCES','EBUSY']){
    let attempts=0;const error=nativeError(code),h=controlled({rename:()=>{if(++attempts<=3)throw error;return 'native-result';}});
    assert.equal(h.rename('candidate','existing'),'native-result');assert.equal(h.calls.length,4);assert.deepEqual(h.sleeps,[20,40,80]);assert.ok(h.calls.every(([from,to])=>from==='candidate'&&to==='existing'));
  }
  let attempts=0;const h=controlled({rename:()=>{if(++attempts===1)throw nativeError('EPERM');}});h.rename('a','b');assert.equal(h.calls.length,2);assert.deepEqual(h.sleeps,[20]);
});

test('持续失败抛原生错误对象，达到三次重试后不再等待或调用',()=>{
  const error=nativeError('EPERM'),h=controlled({rename:()=>{throw error;}});assert.throws(()=>h.rename('candidate','existing'),value=>value===error);assert.equal(h.calls.length,4);assert.deepEqual(h.sleeps,[20,40,80]);
});

test('非Windows或非重试错误立即原样抛出；重试中变为其他错误也立即停止',()=>{
  for(const platform of ['linux','darwin'])for(const code of ['EPERM','EACCES','EBUSY']){const error=nativeError(code),h=controlled({platform,rename:()=>{throw error;}});assert.throws(()=>h.rename('a','b'),value=>value===error);assert.equal(h.calls.length,1);assert.deepEqual(h.sleeps,[]);}
  for(const code of ['ENOENT','EIO','ENOSPC','EXDEV',undefined]){const error=nativeError(code),h=controlled({rename:()=>{throw error;}});assert.throws(()=>h.rename('a','b'),value=>value===error);assert.equal(h.calls.length,1);assert.deepEqual(h.sleeps,[]);}
  const transient=nativeError('EPERM'),permanent=nativeError('EIO');let calls=0;const h=controlled({rename:()=>{throw ++calls===1?transient:permanent;}});assert.throws(()=>h.rename('a','b'),value=>value===permanent);assert.equal(h.calls.length,2);assert.deepEqual(h.sleeps,[20]);
});

test('持续rename拒绝不copy/delete旧目标或新候选，两份原内容均保留',t=>{
  const directory=fixture(t),source=path.join(directory,'candidate.tmp'),target=path.join(directory,'existing.json');fs.writeFileSync(source,'new candidate');fs.writeFileSync(target,'old content');
  const error=nativeError('EBUSY'),h=controlled({rename:()=>{throw error;}});assert.throws(()=>h.rename(source,target),value=>value===error);
  assert.equal(fs.readFileSync(source,'utf8'),'new candidate');assert.equal(fs.readFileSync(target,'utf8'),'old content');assert.deepEqual(fs.readdirSync(directory).sort(),['candidate.tmp','existing.json']);
});

test('Store/ContactStore替换持续失败时旧磁盘与内存均不假成功，恢复后仍能正常保存',t=>{
  const directory=fixture(t),storeFile=path.join(directory,'state.json'),contactFile=path.join(directory,'contacts.json');
  const store=new Store(storeFile),contacts=new ContactStore(contactFile),scope={app:'whatsapp',ownerId:'123@c.us',peerId:'456@c.us'};
  store.saveAccount({platform:'demo',name:'Original account'});contacts.saveField(scope,'remarks','Original note');
  const id=store.state.selectedId,oldStore=store.state,oldContacts=contacts.state,storeBytes=fs.readFileSync(storeFile),contactBytes=fs.readFileSync(contactFile),error=nativeError('EPERM');
  const nativeRename=fs.renameSync,nativeWait=Atomics.wait,calls=[],sleeps=[];
  try{
    fs.renameSync=(source,target)=>{if([storeFile,contactFile].includes(target)){calls.push([source,target]);throw error;}return nativeRename(source,target);};
    Atomics.wait=(_cell,_index,_value,ms)=>{sleeps.push(ms);return'timed-out';};
    assert.throws(()=>store.saveAccount({id,name:'Must not commit'}),value=>value===error);
    assert.throws(()=>contacts.saveField(scope,'remarks','Must not commit'),value=>value===error);
    assert.equal(store.state,oldStore);assert.equal(contacts.state,oldContacts);assert.equal(store.state.accounts[0].name,'Original account');assert.equal(contacts.read(scope).info.remarks,'Original note');
    assert.deepEqual(fs.readFileSync(storeFile),storeBytes);assert.deepEqual(fs.readFileSync(contactFile),contactBytes);
    assert.equal(calls.length,process.platform==='win32'?8:2);assert.deepEqual(sleeps,process.platform==='win32'?[20,40,80,20,40,80]:[]);
  }finally{fs.renameSync=nativeRename;Atomics.wait=nativeWait;}
  store.saveAccount({id,name:'Saved after recovery'});contacts.saveField(scope,'remarks','Saved after recovery');
  assert.equal(new Store(storeFile).state.accounts[0].name,'Saved after recovery');assert.equal(new ContactStore(contactFile).read(scope).info.remarks,'Saved after recovery');
});
