'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const retryDelays=[20,40,80],waitCell=new Int32Array(new SharedArrayBuffer(4));

const own=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);
const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
function within(parent,child){const relative=path.relative(parent,child);return relative===''||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative));}
function packageName(value){
  if(typeof value!=='string'||!value||/[\\\s\x00-\x1f<>:"|?*]/.test(value))throw Error('依赖名称非法');
  const parts=value.split('/');
  if(parts.length===(value.startsWith('@')?2:1)&&parts.every(part=>part&&part!=='.'&&part!=='..')&&(!value.startsWith('@')||parts[0].length>1))return value;
  throw Error('依赖名称非法：'+value);
}
function installLocation(value){
  if(typeof value!=='string'||!value||value.includes('\\')||path.posix.normalize(value)!==value)throw Error('依赖安装路径非法');
  const parts=value.split('/');let name;
  for(let index=0;index<parts.length;){
    if(parts[index++]!=='node_modules'||index>=parts.length)throw Error('依赖安装路径非法：'+value);
    name=parts[index++];
    if(name.startsWith('@')){if(index>=parts.length)throw Error('依赖安装路径非法：'+value);name+='/'+parts[index++];}
    packageName(name);
  }
  return name;
}
function dependencyMap(value,label){
  if(value===undefined)return{};
  if(!object(value))throw Error(label+'不是依赖映射');
  for(const [name,spec]of Object.entries(value)){packageName(name);if(typeof spec!=='string'||!spec||/[\x00-\x1f]/.test(spec))throw Error(label+'版本声明非法');}
  return value;
}
function edges(metadata){
  const result=new Map();
  for(const name of Object.keys(dependencyMap(metadata.dependencies,'dependencies')))result.set(name,false);
  for(const name of Object.keys(dependencyMap(metadata.optionalDependencies,'optionalDependencies')))result.set(name,true);
  for(const name of Object.keys(dependencyMap(metadata.peerDependencies,'peerDependencies')))if(!result.has(name))result.set(name,metadata.peerDependenciesMeta?.[name]?.optional===true);
  return result;
}
function readJSON(file){
  let value;try{value=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}catch(error){throw Error('无法读取依赖清单 '+file+'：'+error.message);}
  if(!object(value))throw Error('依赖清单不是对象：'+file);
  return value;
}
function noLinks(file,stop){
  let current=file;
  while(true){
    const stat=fs.lstatSync(current);
    if(stat.isSymbolicLink())throw Error('不复制链接依赖或链接文件：'+current);
    if(current===stop)break;
    const parent=path.dirname(current);if(parent===current)throw Error('依赖路径越界：'+file);current=parent;
  }
}
function declarationSignature(metadata,field){return JSON.stringify(Object.entries(dependencyMap(metadata[field],field)).sort(([a],[b])=>a.localeCompare(b)));}
function resolveDependency(packages,from,name){
  let parent=from;
  while(true){
    const location=(parent?parent+'/':'')+'node_modules/'+name;
    if(own(packages,location))return location;
    if(!parent)return null;
    const index=parent.lastIndexOf('/node_modules/');parent=index<0?'':parent.slice(0,index);
  }
}
function sourceFiles(directory,sourceRoot){
  const files=[],directories=[];
  function scan(current,relative=''){
    for(const entry of fs.readdirSync(current,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
      if(entry.name==='node_modules')continue; // Each installed dependency is copied only through the locked closure.
      const file=path.join(current,entry.name),local=path.join(relative,entry.name),stat=fs.lstatSync(file);
      if(!within(directory,file)||stat.isSymbolicLink()||!within(sourceRoot,fs.realpathSync(file)))throw Error('依赖内容存在链接或越界：'+file);
      if(stat.isDirectory()){directories.push(local);scan(file,local);}
      else if(stat.isFile())files.push(local);
      else throw Error('依赖内容不是普通文件：'+file);
    }
  }
  scan(directory);return{files,directories};
}
function planRuntimeDependencies(root=path.resolve(__dirname,'..')){
  const sourceRoot=fs.realpathSync(path.resolve(root));
  for(const file of ['package.json','package-lock.json']){const full=path.join(sourceRoot,file);noLinks(full,sourceRoot);if(!fs.statSync(full).isFile())throw Error('依赖清单不是普通文件：'+file);}
  const manifest=readJSON(path.join(sourceRoot,'package.json')),lock=readJSON(path.join(sourceRoot,'package-lock.json'));
  if(![2,3].includes(lock.lockfileVersion)||!object(lock.packages)||!object(lock.packages['']))throw Error('需要含packages的npm lockfile v2/v3');
  for(const field of ['dependencies','optionalDependencies','peerDependencies'])if(declarationSignature(manifest,field)!==declarationSignature(lock.packages[''],field))throw Error('package.json与锁文件依赖声明不一致：'+field);
  for(const field of ['name','version'])if(lock.packages[''][field]!==undefined&&lock.packages[''][field]!==manifest[field])throw Error('package.json与锁文件身份不一致：'+field);
  const selected=new Map(),queue=[{location:'',metadata:lock.packages['']}];
  while(queue.length){
    const current=queue.shift();
    for(const [name,optional]of edges(current.metadata)){
      const location=resolveDependency(lock.packages,current.location,name);
      if(!location){if(optional)continue;throw Error('锁文件缺少运行依赖：'+name);}
      if(selected.has(location))continue;
      installLocation(location);const metadata=lock.packages[location];
      // devOptional can also be an optional production dependency; reachability,
      // rather than that flag alone, decides whether it belongs to this closure.
      if(!object(metadata)||metadata.dev||metadata.link)throw Error('运行依赖不能是dev/link条目：'+location);
      if(typeof metadata.version!=='string'||!metadata.version)throw Error('依赖没有锁定版本：'+location);
      selected.set(location,metadata);queue.push({location,metadata});
    }
  }
  const packages=[...selected].sort(([a],[b])=>a.localeCompare(b)).map(([location,metadata])=>{
    const directory=path.resolve(sourceRoot,...location.split('/'));
    if(!within(path.join(sourceRoot,'node_modules'),directory))throw Error('依赖路径越界：'+location);
    noLinks(directory,sourceRoot);
    if(!fs.statSync(directory).isDirectory()||!within(sourceRoot,fs.realpathSync(directory)))throw Error('依赖目录无效：'+location);
    noLinks(path.join(directory,'package.json'),sourceRoot);const installed=readJSON(path.join(directory,'package.json'));
    const name=metadata.name||installLocation(location);
    if(installed.name!==name||installed.version!==metadata.version)throw Error('已安装依赖名称/版本与锁文件不匹配：'+location);
    for(const field of ['dependencies','optionalDependencies','peerDependencies'])if(declarationSignature(installed,field)!==declarationSignature(metadata,field))throw Error('已安装依赖声明与锁文件不匹配：'+location+' '+field);
    return{name,version:metadata.version,location,directory,...sourceFiles(directory,sourceRoot)};
  });
  return{root:sourceRoot,packages};
}

function assertNewTarget(target){
  try{fs.lstatSync(target);}catch(error){if(error.code==='ENOENT')return;throw error;}
  throw Error('运行依赖目标已存在，未覆盖：'+target);
}
function renameRuntimeStageSync(stage,target){
  // File replacement permits an existing target; publishing a new dependency
  // directory must recheck even empty/dangling targets before every retry.
  for(let attempt=0;;attempt++){
    assertNewTarget(target);
    try{return fs.renameSync(stage,target);}catch(error){
      if(process.platform!=='win32'||!['EPERM','EACCES','EBUSY'].includes(error.code)||attempt>=retryDelays.length)throw error;
      Atomics.wait(waitCell,0,0,retryDelays[attempt]);
    }
  }
}

function copyRuntimeDependencies({root=path.resolve(__dirname,'..'),destination}={}){
  if(typeof destination!=='string'||!destination)throw Error('必须指定新的node_modules目标目录');
  const target=path.resolve(destination),parent=path.dirname(target),plan=planRuntimeDependencies(root);
  if(path.basename(target)!=='node_modules'||within(path.join(plan.root,'node_modules'),target)||within(target,plan.root))throw Error('运行依赖目标路径非法');
  assertNewTarget(target);
  let ancestor=parent;
  while(!fs.existsSync(ancestor)){const next=path.dirname(ancestor);if(next===ancestor)throw Error('运行依赖目标无有效父目录');ancestor=next;}
  noLinks(ancestor,path.parse(ancestor).root);
  // All source checks finish before creating any destination content.
  fs.mkdirSync(parent,{recursive:true});
  const stage=path.join(parent,'.runtime-dependencies-'+randomUUID());
  if(path.dirname(stage)!==parent)throw Error('临时目录越界');
  fs.mkdirSync(stage);
  try{
    for(const item of plan.packages){
      const relative=item.location.slice('node_modules/'.length),output=path.resolve(stage,...relative.split('/'));
      if(!within(stage,output))throw Error('运行依赖目标越界');
      fs.mkdirSync(output,{recursive:true});
      for(const directory of item.directories)fs.mkdirSync(path.join(output,directory),{recursive:true});
      for(const local of item.files){
        const source=path.join(item.directory,local);noLinks(source,plan.root);
        if(!fs.statSync(source).isFile()||!within(item.directory,fs.realpathSync(source)))throw Error('依赖源文件在复制前变化：'+source);
        fs.copyFileSync(source,path.join(output,local),fs.constants.COPYFILE_EXCL);
      }
    }
    renameRuntimeStageSync(stage,target);
  }catch(error){
    // Only this invocation's random, checked sibling staging directory is removed.
    if(path.dirname(stage)===parent&&path.basename(stage).startsWith('.runtime-dependencies-'))fs.rmSync(stage,{recursive:true,force:true});
    throw error;
  }
  return{destination:target,packages:plan.packages.map(({name,version,location})=>({name,version,location}))};
}

module.exports={copyRuntimeDependencies,planRuntimeDependencies};
