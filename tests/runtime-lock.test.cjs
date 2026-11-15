'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {prepare,validateRuntime,validateZip,findZip}=require('../scripts/prepare-runtime.cjs');
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const base=path.resolve(__dirname,'../output/runtime-lock-tests');fs.mkdirSync(base,{recursive:true});
function fixture(t){
  const directory=fs.mkdtempSync(path.join(base,'run-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const contents={'electron.exe':'public executable fixture','version':'44.4.3','resources/default_app.asar':'public resource fixture'},archive=Buffer.from('public archive fixture');
  const manifest={version:'44.4.3',platform:'win32',arch:'x64',archive:{name:'electron-v44.4.3-win32-x64.zip',sha256:digest(archive),url:'https://github.com/electron/electron/releases/download/v44.4.3/electron-v44.4.3-win32-x64.zip'},files:Object.fromEntries(Object.entries(contents).map(([name,value])=>[name,digest(value)]))};
  const cacheDirectory=path.join(directory,'cache'),runtimeDirectory=path.join(directory,'runtime');let extracted=0;
  const populate=target=>{for(const [name,value]of Object.entries(contents)){const file=path.join(target,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,value);}};
  const cache=(folder,name=manifest.archive.name,data=archive)=>{const file=path.join(cacheDirectory,folder,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data);return file;};
  const options={runtimeDirectory,cacheDirectory,zip:undefined,manifest,extract:(_file,target)=>{extracted++;populate(target);}};
  return{directory,manifest,cache,populate,options,runtimeDirectory,cacheDirectory,extracted:()=>extracted};
}
test('automatic cache selects only the pinned release even when an old cache sorts first',t=>{
  const f=fixture(t);f.cache('a-old','electron-v25.0.0-win32-x64.zip');const selected=f.cache('z-pinned');
  assert.equal(findZip(f.cacheDirectory,f.manifest),selected);prepare(f.options);assert.equal(f.extracted(),1);
  const recorded=JSON.parse(fs.readFileSync(path.join(f.runtimeDirectory,'runtime-source.json'),'utf8'));assert.equal(recorded.source,selected);assert.equal(recorded.sha256,f.manifest.archive.sha256);
});
test('wrong cached or explicit archive is rejected before extraction',t=>{
  for(const explicit of [false,true]){const f=fixture(t),zip=f.cache('bad',f.manifest.archive.name,'modified');assert.throws(()=>prepare({...f.options,...(explicit?{zip}:{})}),/SHA-256/);assert.equal(f.extracted(),0);assert.equal(fs.existsSync(f.runtimeDirectory),false);}
  const f=fixture(t);const old=f.cache('old','electron-v25.0.0-win32-x64.zip');assert.equal(findZip(f.cacheDirectory,f.manifest),null);assert.throws(()=>prepare({...f.options,zip:old}),/44\.4\.3/);
});
test('existing runtime version and all locked native files are validated without replacement',t=>{
  for(const [file,data,pattern]of [['version','25.0.0',/版本不符/],['electron.exe','modified binary',/完整性/],['resources/default_app.asar','modified resources',/完整性/]]){
    const f=fixture(t);f.populate(f.runtimeDirectory);fs.writeFileSync(path.join(f.runtimeDirectory,file),data);assert.throws(()=>prepare(f.options),pattern);assert.equal(fs.readFileSync(path.join(f.runtimeDirectory,file),'utf8'),data);assert.equal(f.extracted(),0);assert.equal(fs.existsSync(path.join(f.runtimeDirectory,'resources/app')),false);
  }
});
test('explicit ZIP is checked even with an otherwise valid existing runtime',t=>{
  const f=fixture(t);f.populate(f.runtimeDirectory);const zip=f.cache('bad',f.manifest.archive.name,'modified');assert.throws(()=>prepare({...f.options,zip}),/SHA-256/);assert.equal(f.extracted(),0);
});
test('failed extraction validation removes only its isolated stage, preserving an existing neighbor',t=>{
  const f=fixture(t);f.cache('good');fs.writeFileSync(path.join(f.directory,'keep'),'unrelated');
  assert.throws(()=>prepare({...f.options,extract:(_zip,stage)=>{f.populate(stage);fs.writeFileSync(path.join(stage,'electron.exe'),'corrupt');}}),/完整性/);
  assert.equal(fs.existsSync(f.runtimeDirectory),false);assert.equal(fs.readFileSync(path.join(f.directory,'keep'),'utf8'),'unrelated');assert.deepEqual(fs.readdirSync(f.directory).sort(),['cache','keep']);
});
test('valid existing runtime needs no archive or extraction and preserves native files',t=>{
  const f=fixture(t);f.populate(f.runtimeDirectory);assert.equal(validateRuntime(f.runtimeDirectory,f.manifest),path.join(f.runtimeDirectory,'electron.exe'));prepare(f.options);assert.equal(f.extracted(),0);assert.match(fs.readFileSync(path.join(f.runtimeDirectory,'resources/app/index.cjs'),'utf8'),/src\/main\.cjs/);
});
test('runtime lock pins the official 44.4.3 Windows x64 archive and all shipping native components',()=>{
  const lock=require('../scripts/electron-runtime-lock.json');assert.equal(lock.version,'44.4.3');assert.equal(lock.platform,'win32');assert.equal(lock.arch,'x64');assert.equal(lock.archive.sha256,'790a355b684d5c7cc8dc3cdd8c4cca7c4b2d054685427c7554a956879a82e70b');
  for(const name of ['electron.exe','version','ffmpeg.dll','resources/default_app.asar','locales/en-US.pak','locales/zh-CN.pak'])assert.match(lock.files[name],/^[a-f0-9]{64}$/);
});
