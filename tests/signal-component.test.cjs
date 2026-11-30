'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {buildFeed}=require('../scripts/signal/build-component.cjs');
const {electronFiles}=require('../scripts/package-signal.cjs');
const {SignalComponentStore,manifest}=require('../src/signal-component.cjs');
const {INSTALLED_FILES,UPSTREAM_VERSION,UPSTREAM_COMMIT,hashFile}=require('../src/signal-runtime.cjs');
const laterVersions = [1, 2, 3].map(offset => {
  const [major, minor] = UPSTREAM_VERSION.split('.').map(Number);
  return [major, minor + offset, 0].join('.');
});
const next=laterVersions[0],commit='2'.repeat(40);
function write(name,value){
  fs.mkdirSync(path.dirname(name),{recursive:true});
  fs.writeFileSync(name,value);
}
function distribution(directory,version,upstreamCommit) {
  for (const file of [...electronFiles.map(s=>'client/'+s),'client/locales/en-US.pak','client/resources/licenses/LICENSE',
    'client/resources/licenses/ACKNOWLEDGMENTS.md',...INSTALLED_FILES]) write(path.join(directory,file),version+file);
  write(path.join(directory,'runtime.json'),JSON.stringify({schema:2,protocol:3,upstreamVersion:version,upstreamCommit,
    artifacts:Object.fromEntries(INSTALLED_FILES.map(file=>[file,hashFile(path.join(directory,file))]))}));
}
function fixture(t) {
  const root=fs.mkdtempSync(path.join(__dirname,'../output/signal-component-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const directory=path.join(root,'data','signal-components'),source=path.join(root,'source'),localFeedDirectory=path.join(root,'feed');
  distribution(path.join(root,'resources','signal'),UPSTREAM_VERSION,UPSTREAM_COMMIT);
  distribution(source,next,commit);
  const latest=buildFeed(source,localFeedDirectory);
  const create=overrides=>new SignalComponentStore({root,directory,localFeedDirectory,...overrides});
  return {root,directory,source,feed:localFeedDirectory,latest,create,store:create()};
}
test('下载和校验期间保留旧组件，原子切换持久化，重试不重复下载',async t=>{
  const f=fixture(t);
  const account=path.join(f.root,'data/signal/example/profile-marker');
  write(account,'existing account');
  assert.equal(f.store.discover().version,UPSTREAM_VERSION);
  const percentages=[];
  const staged=await f.store.stage({onProgress:value=>percentages.push(value)});
  assert.equal(percentages.at(-1),100);
  assert.equal(staged.candidate.getRuntime().version,next);
  assert.equal(f.create().discover().getRuntime().version,UPSTREAM_VERSION);
  await f.store.activate(staged);
  await f.store.discard(staged);
  assert.equal(f.create().discover().getRuntime().version,next);
  fs.unlinkSync(path.join(f.feed,f.latest.url));
  assert.equal(await f.create().stage(),null);
  assert.equal(fs.readFileSync(account,'utf8'),'existing account');
});
test('已验证候选可安全撤销；下载截断和选择文件路径越界不能成为活跃版本',async t=>{
  const f=fixture(t),staged=await f.store.stage();
  await f.store.discard(staged);
  assert.deepEqual(fs.readdirSync(f.directory),[]);
  const archive=path.join(f.feed,f.latest.url);
  fs.truncateSync(archive,5);
  await assert.rejects(f.store.stage(),/下载校验/);
  assert.deepEqual(fs.readdirSync(f.directory),[]);
  assert.equal(f.create().discover().getRuntime().version,UPSTREAM_VERSION);
  write(path.join(f.directory,'active.json'),JSON.stringify({schema:1,version:next,commit,folder:'../../profiles',manifestHash:'1'.repeat(64)}));
  assert.equal(f.create().discover().available,false);
});
test('清单绑定组件类型、协议、同源固定文件名；返回 404 和重定向失败时保留旧组件',async t=>{
  const f=fixture(t);
  for(const bad of [{url:'https://other.invalid/setup.exe'},{arch:'ia32'},{protocol:4},{size:0},{sha256:'x'}])
    assert.throws(()=>manifest({...f.latest,...bad}),/清单/);
  assert.throws(()=>f.create({feedURL:'http://other.invalid/signal/latest.json'}),/更新源/);
  const store=f.create({localFeedDirectory:null,fetchImpl:async(url,opts)=>{
    assert.equal(url.href,'https://104.194.153.247/flyme/signal/v3/latest.json');
    assert.equal(opts.redirect,'error');
    return new Response('',{status:404});
  }});
  await assert.rejects(store.stage(),/HTTP 404/);
  assert.equal(store.discover().version,UPSTREAM_VERSION);
});
test('主程序升级后同上游版本优先选用修复后的内置组件，保留账号和旧独立目录',t=>{
  const f=fixture(t);
  const folder='build-00000000-0000-0000-0000-000000000001';
  const prior=path.join(f.directory,folder);
  distribution(prior,UPSTREAM_VERSION,UPSTREAM_COMMIT);
  write(path.join(f.directory,'active.json'),JSON.stringify({schema:1,version:UPSTREAM_VERSION,commit:UPSTREAM_COMMIT,folder,manifestHash:hashFile(path.join(prior,'runtime.json'))}));
  const account=path.join(f.root,'data/signal/example/profile-marker');
  write(account,'existing account');
  assert.equal(f.store.discover().getRuntime().windowHost,path.join(f.root,'resources','signal','SignalWindowHost.exe'));
  assert.ok(fs.existsSync(path.join(prior,'runtime.json')));
  assert.equal(fs.readFileSync(account,'utf8'),'existing account');
});
test('更新期间中断下载后清理半包，当前账号仍使用旧组件',async t=>{
  const f=fixture(t),controller=new AbortController();
  const store=f.create({localFeedDirectory:null,fetchImpl:async url=>{
    if(url.pathname.endsWith('latest.json'))return Response.json(f.latest);
    return new Response(fs.readFileSync(path.join(f.feed,f.latest.url)));
  }});
  await assert.rejects(store.stage({signal:controller.signal,onProgress:()=>controller.abort()}),/abort/i);
  assert.deepEqual(fs.readdirSync(f.directory),[]);
  assert.equal(store.discover().getRuntime().version,UPSTREAM_VERSION);
});
test('连续三次升级仅保留当前和上一组件，保留未知目录与原账号文件',async t=>{
  const f=fixture(t),unrelated=path.join(f.directory,'build-00000000-0000-0000-0000-000000000000','sentinel');
  const profile=path.join(f.root,'data/signal/original/account');
  write(unrelated,'unknown');write(profile,'account');
  const dirs=[];
  for(const [index,version] of laterVersions.entries()) {
    let feed=f.feed;
    if(index){
      distribution(f.source,version,commit);
      feed=path.join(f.root,'feed-'+index);
      buildFeed(f.source,feed);
    }
    const store=f.create({localFeedDirectory:feed});
    const staged=await store.stage();
    dirs.push(path.dirname(staged.candidate.getRuntime().windowHost));
    await store.activate(staged);
    await store.discard(staged);
    assert.equal(f.create().discover().getRuntime().version,version);
  }
  assert.deepEqual(dirs.map(s=>fs.existsSync(s)),[false,true,true]);
  assert.equal(fs.readFileSync(unrelated,'utf8'),'unknown');
  assert.equal(fs.readFileSync(profile,'utf8'),'account');
});
test('包内越界文件即使整包摘要匹配也不解压',async t=>{
  const f=fixture(t),archive=path.join(f.feed,f.latest.url);
  const script=`$ProgressPreference='SilentlyContinue'; Add-Type -AssemblyName System.IO.Compression; Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip=[IO.Compression.ZipFile]::Open($env:FLYME_TEST_ARCHIVE,[IO.Compression.ZipArchiveMode]::Update)
  try {[void]$zip.CreateEntry('client/../../escaped.txt')} finally {$zip.Dispose()}`;
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,env:{...process.env,FLYME_TEST_ARCHIVE:archive}});
  write(path.join(f.feed,'latest.json'),JSON.stringify({...f.latest,size:fs.statSync(archive).size,sha256:createHash('sha256').update(fs.readFileSync(archive)).digest('hex')}));
  await assert.rejects(f.store.stage(),/解压失败/);
  assert.deepEqual(fs.readdirSync(f.directory),[]);
});
