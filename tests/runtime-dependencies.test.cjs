'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {copyRuntimeDependencies,planRuntimeDependencies}=require('../scripts/copy-runtime-dependencies.cjs');
const base=path.resolve(__dirname,'../output/tests');fs.mkdirSync(base,{recursive:true});
function fixture(t){
  const directory=fs.mkdtempSync(path.join(base,'runtime-deps-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const root=path.join(directory,'project'),destination=path.join(directory,'assembly','node_modules');fs.mkdirSync(root);
  const manifest={name:'fixture-app',version:'1.0.0',dependencies:{alpha:'1.0.0'},devDependencies:{devtool:'1.0.0'}};
  const packages={'':{name:manifest.name,version:manifest.version,dependencies:manifest.dependencies,devDependencies:manifest.devDependencies}};
  function install(location,metadata,extra={}){
    packages[location]=metadata;const folder=path.join(root,...location.split('/'));fs.mkdirSync(folder,{recursive:true});
    const name=metadata.name||location.split('/node_modules/').at(-1).replace(/^node_modules\//,'');
    const value={name,version:metadata.version,...Object.fromEntries(['dependencies','optionalDependencies','peerDependencies','peerDependenciesMeta'].filter(key=>metadata[key]!==undefined).map(key=>[key,metadata[key]])),...extra};
    fs.writeFileSync(path.join(folder,'package.json'),JSON.stringify(value));fs.writeFileSync(path.join(folder,'index.js'),'module.exports='+JSON.stringify(name)+';');fs.writeFileSync(path.join(folder,'LICENSE'),'license-'+name);return folder;
  }
  install('node_modules/alpha',{version:'1.0.0',dependencies:{'@fixture/scoped':'2.0.0',shared:'1.0.0'},peerDependencies:{peer:'1.0.0',optionalPeer:'1.0.0'},peerDependenciesMeta:{optionalPeer:{optional:true}}});
  install('node_modules/@fixture/scoped',{version:'2.0.0',dependencies:{shared:'2.0.0'}});
  install('node_modules/@fixture/scoped/node_modules/shared',{version:'2.0.0'});
  install('node_modules/shared',{version:'1.0.0'});install('node_modules/peer',{version:'1.0.0'});
  install('node_modules/devtool',{version:'1.0.0',dev:true});install('node_modules/unreferenced',{version:'1.0.0'});
  packages['node_modules/local-link']={link:true,resolved:'../private'};
  for(const name of ['data','evidence']){fs.mkdirSync(path.join(root,name));fs.writeFileSync(path.join(root,name,'private.txt'),'do not copy');}
  fs.writeFileSync(path.join(root,'.env'),'do not copy');
  function save(){fs.writeFileSync(path.join(root,'package.json'),JSON.stringify(manifest));fs.writeFileSync(path.join(root,'package-lock.json'),JSON.stringify({lockfileVersion:3,packages}));}
  save();return{root,destination,directory,manifest,packages,install,save};
}
test('只复制锁定production闭包，支持scoped/nested/peer并保留许可证，不带dev或根私有文件',t=>{
  const f=fixture(t),result=copyRuntimeDependencies(f);
  assert.deepEqual(result.packages.map(item=>item.location),['node_modules/@fixture/scoped','node_modules/@fixture/scoped/node_modules/shared','node_modules/alpha','node_modules/peer','node_modules/shared']);
  assert.equal(fs.readFileSync(path.join(f.destination,'@fixture/scoped/LICENSE'),'utf8'),'license-@fixture/scoped');
  assert.equal(require(path.join(f.destination,'@fixture/scoped/node_modules/shared')),'shared');
  for(const name of ['devtool','local-link','unreferenced','data','evidence','.env','.package-lock.json'])assert.equal(fs.existsSync(path.join(f.destination,name)),false);
  assert.deepEqual(fs.readdirSync(path.dirname(f.destination)),['node_modules']);
});
test('包内未声明node_modules不会随父包整体带出，只有锁闭包的嵌套模块进入目标',t=>{
  const f=fixture(t),stray=path.join(f.root,'node_modules/alpha/node_modules/stray');fs.mkdirSync(stray,{recursive:true});fs.writeFileSync(path.join(stray,'secret'),'unlisted');
  copyRuntimeDependencies(f);assert.equal(fs.existsSync(path.join(f.destination,'alpha/node_modules/stray')),false);assert.equal(fs.existsSync(path.join(f.destination,'@fixture/scoped/node_modules/shared/LICENSE')),true);
});
test('缺少锁条目或安装目录、版本/声明不匹配时在写目标前失败',t=>{
  for(const mutate of [f=>delete f.packages['node_modules/peer'],f=>fs.rmSync(path.join(f.root,'node_modules/peer'),{recursive:true}),f=>fs.writeFileSync(path.join(f.root,'node_modules/peer/package.json'),JSON.stringify({name:'peer',version:'9.0.0'})),f=>{f.packages['node_modules/alpha'].dependencies.extra='1.0.0';}]){
    const f=fixture(t);mutate(f);f.save();assert.throws(()=>copyRuntimeDependencies(f));assert.equal(fs.existsSync(path.dirname(f.destination)),false);
  }
});
test('根清单与锁不同步、可达dev/link依赖被拒绝，未引用条目不会复制',t=>{
  for(const mutate of [f=>{f.manifest.dependencies={alpha:'2.0.0'};},f=>{f.packages['node_modules/peer'].dev=true;},f=>{f.packages['node_modules/peer'].link=true;}]){
    const f=fixture(t);mutate(f);f.save();assert.throws(()=>copyRuntimeDependencies(f),/不一致|dev\/link/);assert.equal(fs.existsSync(f.destination),false);
  }
});
test('非法依赖名与目录越界不能访问或复制根真实资料',t=>{
  const f=fixture(t);f.manifest.dependencies={'../data':'1.0.0'};f.packages[''].dependencies=f.manifest.dependencies;f.save();assert.throws(()=>copyRuntimeDependencies(f),/非法/);assert.equal(fs.readFileSync(path.join(f.root,'data/private.txt'),'utf8'),'do not copy');assert.equal(fs.existsSync(f.destination),false);
  for(const target of [path.join(f.root,'node_modules'),path.join(f.root,'node_modules/nested/node_modules'),f.root,path.dirname(f.root)])assert.throws(()=>copyRuntimeDependencies({root:f.root,destination:target}));
});
test('非法目标路径独立拒绝，尚未开始的复制不删除任何已有目录',t=>{
  const f=fixture(t);
  for(const target of [path.join(f.root,'node_modules/nested/node_modules'),f.root,path.dirname(f.root),path.join(f.directory,'arbitrary')])assert.throws(()=>copyRuntimeDependencies({root:f.root,destination:target}),/目标路径非法/);
  assert.equal(fs.readFileSync(path.join(f.root,'data/private.txt'),'utf8'),'do not copy');assert.equal(fs.existsSync(f.destination),false);
});
test('包目录junction和包内链接拒绝，不能把外部文件经依赖打入',t=>{
  const f=fixture(t),outside=path.join(f.directory,'outside');fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'secret'),'outside');
  fs.symlinkSync(outside,path.join(f.root,'node_modules/alpha/linked'),process.platform==='win32'?'junction':'dir');assert.throws(()=>copyRuntimeDependencies(f),/链接/);assert.equal(fs.existsSync(f.destination),false);
  fs.rmSync(path.join(f.root,'node_modules/alpha/linked'));fs.rmSync(path.join(f.root,'node_modules/peer'),{recursive:true});fs.symlinkSync(outside,path.join(f.root,'node_modules/peer'),process.platform==='win32'?'junction':'dir');assert.throws(()=>copyRuntimeDependencies(f),/链接/);assert.equal(fs.readFileSync(path.join(outside,'secret'),'utf8'),'outside');
});
test('目标存在或父目录是junction时不覆盖不写入，原文件原样保留',t=>{
  const f=fixture(t);fs.mkdirSync(f.destination,{recursive:true});fs.writeFileSync(path.join(f.destination,'keep'),'original');assert.throws(()=>copyRuntimeDependencies(f),/已存在/);assert.equal(fs.readFileSync(path.join(f.destination,'keep'),'utf8'),'original');
  const outside=path.join(f.directory,'target-outside');fs.mkdirSync(outside);const linked=path.join(f.directory,'linked');fs.symlinkSync(outside,linked,process.platform==='win32'?'junction':'dir');assert.throws(()=>copyRuntimeDependencies({root:f.root,destination:path.join(linked,'node_modules')}),/链接/);assert.deepEqual(fs.readdirSync(outside),[]);
});
test('循环production依赖去重、optional peer未安装不强制，read-only plan不创建目标',t=>{
  const f=fixture(t);f.packages['node_modules/peer'].dependencies={alpha:'1.0.0'};f.install('node_modules/peer',f.packages['node_modules/peer']);f.save();const plan=planRuntimeDependencies(f.root);assert.equal(plan.packages.length,5);assert.equal(fs.existsSync(path.dirname(f.destination)),false);copyRuntimeDependencies(f);assert.equal(fs.existsSync(path.join(f.destination,'optionalPeer')),false);
});
test('可达production optional依赖保留，devOptional不是纯dev标记，缺锁optional可省略',t=>{
  const f=fixture(t);f.manifest.optionalDependencies={optionalRuntime:'1.0.0',absentOptional:'1.0.0'};f.packages[''].optionalDependencies=f.manifest.optionalDependencies;f.install('node_modules/optionalRuntime',{version:'1.0.0',devOptional:true,optional:true});f.save();
  const result=copyRuntimeDependencies(f);assert.ok(result.packages.some(item=>item.name==='optionalRuntime'));assert.equal(fs.existsSync(path.join(f.destination,'absentOptional')),false);
});

test('staging目录Windows瞬时rename拒绝后仅重试同一原生路径并完整提交',t=>{
  const f=fixture(t),nativeRename=fs.renameSync,calls=[],error=Object.assign(Error('Transient staging rename denial'),{code:'EPERM'});
  t.mock.method(fs,'renameSync',(source,target)=>{
    if(target!==f.destination)return nativeRename(source,target);
    calls.push([source,target]);if(calls.length===1)throw error;return nativeRename(source,target);
  });
  if(process.platform!=='win32'){
    assert.throws(()=>copyRuntimeDependencies(f),value=>value===error);assert.equal(calls.length,1);assert.equal(fs.existsSync(f.destination),false);return;
  }
  const result=copyRuntimeDependencies(f);assert.equal(result.packages.length,5);assert.ok(calls.length>=2&&calls.length<=4);
  assert.ok(calls.every(([source,target])=>source===calls[0][0]&&target===f.destination));
  assert.equal(path.dirname(calls[0][0]),path.dirname(f.destination));assert.match(path.basename(calls[0][0]),/^\.runtime-dependencies-/);
  assert.equal(fs.readFileSync(path.join(f.destination,'alpha/LICENSE'),'utf8'),'license-alpha');
  assert.deepEqual(fs.readdirSync(path.dirname(f.destination)),['node_modules']);
});

test('staging目录rename持续拒绝有界失败并抛原错误，只清理本次stage不碰邻居',t=>{
  const f=fixture(t),nativeRename=fs.renameSync,calls=[],error=Object.assign(Error('Persistent staging rename denial'),{code:'EPERM'}),parent=path.dirname(f.destination),sibling=path.join(parent,'unrelated');
  fs.mkdirSync(sibling,{recursive:true});fs.writeFileSync(path.join(sibling,'keep'),'unrelated contents');
  t.mock.method(fs,'renameSync',(source,target)=>{if(target!==f.destination)return nativeRename(source,target);calls.push([source,target]);throw error;});
  assert.throws(()=>copyRuntimeDependencies(f),value=>value===error);assert.equal(calls.length,process.platform==='win32'?4:1);
  assert.ok(calls.every(([source,target])=>source===calls[0][0]&&target===f.destination));
  assert.equal(fs.existsSync(f.destination),false);assert.equal(fs.existsSync(calls[0][0]),false);
  assert.equal(fs.readFileSync(path.join(sibling,'keep'),'utf8'),'unrelated contents');assert.deepEqual(fs.readdirSync(parent),['unrelated']);
});

test('retry期间出现未知目录或文件目标时原样保留，不复制或删除目标作为回退',t=>{
  for(const kind of ['empty-directory','nonempty-directory','file']){
    const f=fixture(t),nativeRename=fs.renameSync,calls=[],error=Object.assign(Error('Transient denial with a concurrently created target'),{code:'EPERM'});let original;
    const mock=t.mock.method(fs,'renameSync',(source,target)=>{
      if(target!==f.destination)return nativeRename(source,target);calls.push([source,target]);
      if(calls.length===1){
        if(kind==='file')fs.writeFileSync(target,'unknown target file');else{fs.mkdirSync(target);if(kind==='nonempty-directory')fs.writeFileSync(path.join(target,'keep'),'unknown target directory');}
        original=fs.statSync(target);throw error;
      }
      return nativeRename(source,target);
    });
    try{
      assert.throws(()=>copyRuntimeDependencies(f),process.platform==='win32'?/目标已存在/:value=>value===error);assert.equal(calls.length,1);
      assert.equal(fs.statSync(f.destination).ino,original.ino);assert.equal(fs.existsSync(calls[0][0]),false);
      if(kind==='file')assert.equal(fs.readFileSync(f.destination,'utf8'),'unknown target file');
      else if(kind==='nonempty-directory')assert.deepEqual(fs.readdirSync(f.destination),['keep']);else assert.deepEqual(fs.readdirSync(f.destination),[]);
      if(kind==='nonempty-directory')assert.equal(fs.readFileSync(path.join(f.destination,'keep'),'utf8'),'unknown target directory');
      assert.deepEqual(fs.readdirSync(path.dirname(f.destination)),['node_modules']);
    }finally{mock.mock.restore();}
  }
});

test('staging目录非瞬时rename错误立即抛出，不删除未知邻居或重试',t=>{
  const f=fixture(t),nativeRename=fs.renameSync,error=Object.assign(Error('Non-retryable staging I/O error'),{code:'EIO'}),calls=[];
  t.mock.method(fs,'renameSync',(source,target)=>{if(target!==f.destination)return nativeRename(source,target);calls.push([source,target]);throw error;});
  assert.throws(()=>copyRuntimeDependencies(f),value=>value===error);assert.equal(calls.length,1);assert.equal(fs.existsSync(f.destination),false);assert.equal(fs.existsSync(calls[0][0]),false);assert.deepEqual(fs.readdirSync(path.dirname(f.destination)),[]);
});
