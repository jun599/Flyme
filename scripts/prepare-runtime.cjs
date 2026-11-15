'use strict';
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const lock=require('./electron-runtime-lock.json');
const root=path.resolve(__dirname,'..');
function sha256(file){
  const hash=crypto.createHash('sha256'),buffer=Buffer.allocUnsafe(1024*1024),fd=fs.openSync(file,'r');
  try{let bytes;while((bytes=fs.readSync(fd,buffer,0,buffer.length,null))>0)hash.update(buffer.subarray(0,bytes));return hash.digest('hex');}
  finally{fs.closeSync(fd);}
}
function validateZip(zip,manifest=lock){
  if(!fs.existsSync(zip)||!fs.lstatSync(zip).isFile()||path.basename(zip)!==manifest.archive.name)throw Error(`需要 Electron ${manifest.version} 官方 Windows x64 ZIP：${manifest.archive.name}`);
  if(sha256(zip)!==manifest.archive.sha256)throw Error('Electron ZIP SHA-256 与锁定的官方发行件不符，未解压');
  return zip;
}
function findZip(cache,manifest=lock){
  if(!fs.existsSync(cache))return null;
  for(const dir of fs.readdirSync(cache,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
    if(!dir.isDirectory())continue;
    const file=path.join(cache,dir.name,manifest.archive.name);
    if(fs.existsSync(file))return validateZip(file,manifest);
  }
  return null;
}
function validateRuntime(directory,manifest=lock){
  if(!fs.existsSync(directory)||!fs.lstatSync(directory).isDirectory())throw Error('Electron 运行时目录缺失或不是普通目录');
  const version=path.join(directory,'version');
  if(!fs.existsSync(version)||fs.readFileSync(version,'utf8').trim()!==manifest.version)throw Error(`现有 Electron 运行时版本不符，需要 ${manifest.version}；未覆盖现有目录`);
  const checked=new Set([directory]);
  for(const [relative,expected]of Object.entries(manifest.files)){
    const file=path.join(directory,relative);
    for(let parent=path.dirname(file);!checked.has(parent);parent=path.dirname(parent)){
      if(!fs.existsSync(parent)||!fs.lstatSync(parent).isDirectory())throw Error('Electron 运行时目录缺失或含链接：'+relative);
      checked.add(parent);
    }
    if(!fs.existsSync(file)||!fs.lstatSync(file).isFile()||sha256(file)!==expected)throw Error('Electron 运行时来源/完整性校验失败：'+relative+'；未覆盖现有目录');
  }
  return path.join(directory,'electron.exe');
}
function extractZip(zip,directory){
  const result=spawnSync('tar.exe',['-xf',zip,'-C',directory],{stdio:'inherit',windowsHide:true});
  if(result.status!==0)throw Error('解压 Electron 运行时失败：'+(result.error?.message||result.status));
}
function prepare({runtimeDirectory=path.join(root,'runtime'),zip=process.env.ELECTRON_ZIP,cacheDirectory=path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'electron','Cache'),manifest=lock,extract=extractZip}={}){
  // An explicitly supplied archive is checked even when a runtime already exists.
  const explicit=zip?validateZip(path.resolve(zip),manifest):null;
  if(!fs.existsSync(runtimeDirectory)){
    const source=explicit||findZip(cacheDirectory,manifest);
    if(!source)throw Error(`未找到锁定的 Electron ${manifest.version} 官方缓存。请设置 ELECTRON_ZIP 为 ${manifest.archive.name} 后运行 npm run prepare-runtime。`);
    const parent=path.dirname(runtimeDirectory);fs.mkdirSync(parent,{recursive:true});
    const stage=fs.mkdtempSync(path.join(parent,'.electron-runtime-'));
    try{
      extract(source,stage);validateRuntime(stage,manifest);
      fs.writeFileSync(path.join(stage,'runtime-source.json'),JSON.stringify({source,version:manifest.version,platform:manifest.platform,arch:manifest.arch,sha256:manifest.archive.sha256,officialURL:manifest.archive.url,description:'官方 ZIP SHA-256 与锁定展开文件校验通过；未使用原软件运行时'},null,2)+'\n');
      if(fs.existsSync(runtimeDirectory))throw Error('运行时目标目录已出现，未覆盖');
      fs.renameSync(stage,runtimeDirectory);
    }finally{if(fs.existsSync(stage))fs.rmSync(stage,{recursive:true,force:true});}
  }else validateRuntime(runtimeDirectory,manifest);
  const entry=path.join(runtimeDirectory,'resources','app');fs.mkdirSync(entry,{recursive:true});
  fs.writeFileSync(path.join(entry,'package.json'),JSON.stringify({name:'free-rebuild',version:require('../package.json').version,main:'index.cjs'}));
  fs.writeFileSync(path.join(entry,'index.cjs'),"require('../../../src/main.cjs');\n");
  return path.join(runtimeDirectory,'electron.exe');
}
if (require.main===module) {try {console.log(prepare());}catch(error) {console.error(error.message);process.exitCode=1;}}
module.exports={prepare,validateRuntime,validateZip,findZip,sha256};
