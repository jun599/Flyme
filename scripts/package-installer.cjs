'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const {packageApp}=require('./package.cjs');
const {MANIFEST,sha256,createManifest,parseManifest,directories,noLinks}=require('./installer/manage.cjs');
const root=path.resolve(__dirname,'..');
const NSIS_VERSION='3.13',NSIS_URL='https://sourceforge.net/projects/nsis/files/NSIS%203/3.13/nsis-3.13.zip/download';
function nsis(value){return String(value).replace(/\$/g,()=>'$$').replace(/"/g,'$\\"').replace(/\r/g,'$\\r').replace(/\n/g,'$\\n');}
function compilerPath(value=process.env.FREE_NSIS_MAKENSIS){
  const candidates=value?[path.resolve(value)]:[path.join(root,'output','tools','nsis-3.13','makensis.exe')];
  const selected=candidates.find(file=>fs.existsSync(file));if(!selected)throw Error('未找到NSIS免安装编译器，请设置FREE_NSIS_MAKENSIS指向官方ZIP中的makensis.exe');noLinks(selected);return selected;
}
function payloadInclude(payload,manifest){
  const lines=['!macro PayloadFiles BASE'];let last;
  for(const entry of [...manifest.files,{path:MANIFEST}]){
    const directory=path.posix.dirname(entry.path),destination='${BASE}'+(directory==='.'?'':'\\'+nsis(directory.replace(/\//g,'\\')));
    if(destination!==last){lines.push('  SetOutPath "'+destination+'"');last=destination;}
    lines.push('  File "/oname='+nsis(path.posix.basename(entry.path))+'" "'+nsis(path.join(payload,...entry.path.split('/')))+'"');
  }
  lines.push('!macroend','!macro RemovePayload');
  for(const entry of [...manifest.files,{path:MANIFEST},{path:'Uninstall.exe'}]){const file='$INSTDIR\\'+nsis(entry.path.replace(/\//g,'\\'));lines.push('  IfFileExists "'+file+'" 0 +3','  Delete "'+file+'"','  IfErrors uninstall_rollback');}
  lines.push('!macroend','!macro RemoveEmptyDirectories');
  for(const directory of directories(manifest.files))lines.push('  RMDir "$INSTDIR\\'+nsis(directory.replace(/\//g,'\\'))+'"');
  lines.push('  RMDir "$INSTDIR"','!macroend');return lines.join('\r\n')+'\r\n';
}
function packageInstaller(destination,{payload:existingPayload,makensis,version=require('../package.json').version,fixture=false}={}){
  if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('安装包版本必须为三段数字');
  const compiler=compilerPath(makensis),output=path.resolve(destination||path.join(root,'release','flyme-installer-'+version));
  if(fs.existsSync(output))throw Error('安装包输出已存在，请使用新目录：'+output);noLinks(output);
  if(existingPayload){
    existingPayload=path.resolve(existingPayload);noLinks(existingPayload);
    // Validate the complete source tree before creating output. Helpers are added below.
    createManifest(existingPayload,version);
  }
  fs.mkdirSync(output,{recursive:true});const payload=path.join(output,'Free-Rebuild');
  if(existingPayload)fs.cpSync(existingPayload,payload,{recursive:true});else packageApp(payload);
  fs.mkdirSync(path.join(payload,'_installer'),{recursive:true});fs.copyFileSync(path.join(__dirname,'installer','manage.cjs'),path.join(payload,'_installer','manage.cjs'));
  const manifest=createManifest(payload,version),buffer=Buffer.from(JSON.stringify(manifest,null,2)+'\n');parseManifest(buffer);fs.writeFileSync(path.join(payload,MANIFEST),buffer);
  const include=path.join(output,'payload.nsh');fs.writeFileSync(include,'\uFEFF'+payloadInclude(payload,manifest),'utf8');
  const notice=path.join(output,'installer-notice.txt');fs.writeFileSync(notice,'\uFEFFFlyme 本地版\r\n\r\n依据 Free 2.4.48 的静态行为与功能规格重建，不是原厂源码，尚未完整等价。真实平台登录、收发、附件和长期运行仍需实际验收。\r\n\r\n安装范围：仅当前 Windows 用户，不申请管理员权限。升级和卸载保留 data 目录中的配置、浏览器登录会话和加密凭据。跨 Windows 用户或机器不保证凭据解密。\r\n\r\n升级或卸载前请正常退出程序（包括托盘）。程序文件遭修改、目标存在冲突文件或其他目录已有安装时将停止，避免覆盖用户文件。\r\n','utf8');
  const artifact=path.join(output,`Flyme-${version}-windows-x64-setup.exe`),manifestHash=sha256(buffer);
  const args=['/INPUTCHARSET','UTF8','/V2',`/DPRODUCT_VERSION=${version}`,`/DOUTPUT_FILE=${artifact}`,`/DPAYLOAD_INCLUDE=${include}`,`/DNOTICE_FILE=${notice}`,`/DMANIFEST_SHA256=${manifestHash}`,path.join(__dirname,'installer.nsi')];
  const compiled=spawnSync(compiler,args,{stdio:'inherit',windowsHide:true,cwd:root});if(compiled.error||compiled.status!==0)throw Error('NSIS编译失败：'+(compiled.error?.message||compiled.status));
  const hash=sha256(fs.readFileSync(artifact));fs.writeFileSync(artifact+'.sha256',hash+'  '+path.basename(artifact)+'\n');
  const sourceFile=path.join(path.dirname(compiler),'source.json');let source=null;if(fs.existsSync(sourceFile))source=JSON.parse(fs.readFileSync(sourceFile,'utf8'));
  const result={artifact,payload,version,fixture,installerSha256:hash,installerSize:fs.statSync(artifact).size,manifestSha256:manifestHash,payloadFiles:manifest.files.length,compiler:{path:compiler,sha256:sha256(fs.readFileSync(compiler)),expectedVersion:NSIS_VERSION,officialUrl:NSIS_URL,source},dataIncluded:false};
  fs.writeFileSync(path.join(output,'installer-build.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));return result;
}
if(require.main===module){
  try{const args=process.argv.slice(2),destination=args.shift(),options={};while(args.length){const key=args.shift();if(key==='--payload')options.payload=args.shift();else if(key==='--makensis')options.makensis=args.shift();else if(key==='--fixture')options.fixture=true;else throw Error('未知参数：'+key);}packageInstaller(destination,options);}catch(error){console.error(error.message);process.exitCode=1;}
}
module.exports={packageInstaller,payloadInclude,compilerPath};
