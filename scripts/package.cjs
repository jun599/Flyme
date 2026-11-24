'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {prepare}=require('./prepare-runtime.cjs');
const {copyRuntimeDependencies}=require('./copy-runtime-dependencies.cjs');
const {prepareSignalDistribution,copySignalDistribution}=require('./package-signal.cjs');
const root=path.resolve(__dirname,'..');
// Copy only the Electron distribution, never runtime logs, caches or profiles.
const runtimeFiles=Object.freeze(['chrome_100_percent.pak','chrome_200_percent.pak','d3dcompiler_47.dll','dxcompiler.dll','dxil.dll','electron.exe','ffmpeg.dll','icudtl.dat','LICENSE','LICENSES.chromium.html','resources.pak','snapshot_blob.bin','v8_context_snapshot.bin','version','vk_swiftshader_icd.json','vk_swiftshader.dll','vulkan-1.dll']);
const runtimeDirectories=Object.freeze(['locales']);
function packageApp(destination=path.join(root,'release','Free-Rebuild'),{signalDistribution=process.env.FREE_SIGNAL_DISTRIBUTION}={}) {
const output=path.resolve(destination);
if (fs.existsSync(output)) throw new Error('输出已存在，请使用新的打包目录：'+output);
const signal=prepareSignalDistribution(root,signalDistribution);
prepare();
fs.mkdirSync(output,{recursive:true});
for(const file of runtimeFiles)fs.copyFileSync(path.join(root,'runtime',file),path.join(output,file));
for(const directory of runtimeDirectories){
  const target=path.join(output,directory);fs.mkdirSync(target);
  for(const entry of fs.readdirSync(path.join(root,'runtime',directory),{withFileTypes:true})){
    if(!entry.isFile()||!entry.name.endsWith('.pak'))throw Error('运行时语言目录包含非发行文件：'+entry.name);
    fs.copyFileSync(path.join(root,'runtime',directory,entry.name),path.join(target,entry.name));
  }
}
fs.renameSync(path.join(output,'electron.exe'),path.join(output,'Free-Rebuild.exe'));
fs.mkdirSync(path.join(output,'resources','app'),{recursive:true});
fs.copyFileSync(path.join(root,'runtime','resources','app','package.json'),path.join(output,'resources','app','package.json'));
fs.writeFileSync(path.join(output,'resources','app','index.cjs'),"require('../../src/main.cjs');\n");
fs.cpSync(path.join(root,'src'),path.join(output,'src'),{recursive:true});
copySignalDistribution(signal,output);
copyRuntimeDependencies({root,destination:path.join(output,'node_modules')});
fs.copyFileSync(path.join(root,'scripts','package-readme.md'),path.join(output,'README.md'));
fs.mkdirSync(path.join(output,'docs'));
fs.copyFileSync(path.join(root,'scripts','package-source-provenance.md'),path.join(output,'docs','source-provenance.md'));
fs.writeFileSync(path.join(output,'启动.bat'),'@echo off\r\ncd /d "%~dp0"\r\nstart "" "Free-Rebuild.exe"\r\n');
console.log(output);
return output;
}
if (require.main===module) packageApp(process.argv[2]);
module.exports={packageApp,runtimeFiles,runtimeDirectories};
