'use strict';
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'), runtime=path.join(root,'runtime');
function findZip() {
  if (process.env.ELECTRON_ZIP) return path.resolve(process.env.ELECTRON_ZIP);
  const cache=path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'electron','Cache');
  if (!fs.existsSync(cache)) return null;
  for (const dir of fs.readdirSync(cache,{withFileTypes:true})) {
    if (!dir.isDirectory()) continue;
    const folder=path.join(cache,dir.name);
    const zip=fs.readdirSync(folder).find(file=>/^electron-v\d+\.\d+\.\d+-win32-x64\.zip$/.test(file));
    if (zip) return path.join(folder,zip);
  }
  return null;
}
function prepare() {
  if (!fs.existsSync(path.join(runtime,'electron.exe'))) {
    const zip=findZip();
    if (!zip||!fs.existsSync(zip)) throw new Error('未找到 Electron 缓存。请从 Electron 官方发布页获取 Windows x64 ZIP，并设置 ELECTRON_ZIP 后运行 npm run prepare-runtime。');
    fs.mkdirSync(runtime,{recursive:true});
    const result=spawnSync('tar.exe',['-xf',zip,'-C',runtime],{stdio:'inherit',windowsHide:true});
    if (result.status!==0) throw new Error('解压 Electron 运行时失败：'+(result.error?.message||result.status));
    fs.writeFileSync(path.join(runtime,'runtime-source.json'),JSON.stringify({source:zip,description:'复用已存在的 Electron ZIP 缓存；未使用原软件主进程或安全清理模块'},null,2));
  }
  const entry=path.join(runtime,'resources','app');fs.mkdirSync(entry,{recursive:true});
  fs.writeFileSync(path.join(entry,'package.json'),JSON.stringify({name:'free-rebuild',version:require('../package.json').version,main:'index.cjs'}));
  fs.writeFileSync(path.join(entry,'index.cjs'),"require('../../../src/main.cjs');\n");
  return path.join(runtime,'electron.exe');
}
if (require.main===module) {try {console.log(prepare());}catch(error) {console.error(error.message);process.exitCode=1;}}
module.exports={prepare};
