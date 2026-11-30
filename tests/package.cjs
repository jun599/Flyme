'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const {planRuntimeDependencies}=require('../scripts/copy-runtime-dependencies.cjs');
const {runtimeFiles,runtimeDirectories}=require('../scripts/package.cjs');
const {sha256:hashFile}=require('../scripts/prepare-runtime.cjs');
const root=path.resolve(__dirname,'..');
const hash=value=>createHash('sha256').update(value).digest('hex');
const slash=value=>value.replaceAll('\\','/');
function within(parent,child){const relative=path.relative(parent,child);return relative===''||relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative);}
function files(directory,directories=[]){
  const result={};
  function visit(current,relative=''){
    for(const entry of fs.readdirSync(current,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
      const file=path.join(current,entry.name),local=relative?relative+'/'+entry.name:entry.name,stat=fs.lstatSync(file);
      assert.equal(stat.isSymbolicLink(),false,'便携验收拒绝链接：'+file);
      if(stat.isDirectory()){directories.push(local);visit(file,local);}
      else{assert.ok(stat.isFile(),'便携验收拒绝非普通文件：'+file);result[local]=hashFile(file);}
    }
  }
  assert.equal(fs.lstatSync(directory).isSymbolicLink(),false,'便携验收拒绝链接目录');visit(directory);return result;
}
function cleanEnvironment(input=process.env){
  const env={...input};
  for(const key of Object.keys(env))if(/^(?:FREE_REBUILD_.*|FREE_SIGNAL_.*|FLYME_SIGNAL_.*|SIGNAL_.*|NODE_CONFIG.*|NODE_PATH|NODE_OPTIONS|ELECTRON_.*|VSCODE_INSPECTOR_OPTIONS|NODE_INSPECT_RESUME_ON_START|PWDEBUG|DEBUG|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY)$/i.test(key))delete env[key];
  return env;
}
function expectedSignal(expected,directories){
  assert.ok(process.env.FREE_SIGNAL_DISTRIBUTION,'请指定 FREE_SIGNAL_DISTRIBUTION，以便从独立的 Signal win-unpacked 构建核对安装载荷');
  const source=JSON.parse(fs.readFileSync(process.env.FREE_SIGNAL_BUILD_RECORD || path.join(root,'runtime/signal/runtime.json'),'utf8'));
  assert.equal(source.schema,1);
  assert.equal(source.protocol,3);
  const clientDirectories=[];
  const client=files(path.resolve(process.env.FREE_SIGNAL_DISTRIBUTION),clientDirectories);
  const prefix='resources/signal/';
  for(const directory of clientDirectories)directories.add(prefix+'client/'+directory);
  for(const [file,digest] of Object.entries(client))expected[prefix+'client/'+file]=digest;
  const artifacts={
    'client/Signal.exe':client['Signal.exe'],
    'client/resources/app.asar':client['resources/app.asar'],
    'SignalWindowHost.exe':hashFile(source.windowHost)
  };
  for(const digest of Object.values(artifacts))assert.match(digest,/^[a-f0-9]{64}$/);
  const metadata={schema:2,protocol:3,upstreamVersion:source.upstreamVersion,upstreamCommit:source.upstreamCommit,artifacts};
  expected[prefix+'SignalWindowHost.exe']=artifacts['SignalWindowHost.exe'];
  expected[prefix+'runtime.json']=hash(JSON.stringify(metadata,null,2)+'\n');
  return {bundles:source.artifacts,version:source.upstreamVersion,files:Object.keys(client).length};
}
function expectedPayload(){
  // An independent enumeration prevents a broad packager copy from silently
  // accepting runtime logs, profiles, developer docs or original evidence.
  assert.deepEqual([...runtimeFiles].sort(),['chrome_100_percent.pak','chrome_200_percent.pak','d3dcompiler_47.dll','dxcompiler.dll','dxil.dll','electron.exe','ffmpeg.dll','icudtl.dat','LICENSE','LICENSES.chromium.html','resources.pak','snapshot_blob.bin','v8_context_snapshot.bin','version','vk_swiftshader_icd.json','vk_swiftshader.dll','vulkan-1.dll'].sort(),'Electron根文件白名单变化必须显式复核');
  assert.deepEqual([...runtimeDirectories],['locales'],'Electron目录只允许locales');
  const expected={},sourceDirectories=[],source=files(path.join(root,'src'),sourceDirectories),plan=planRuntimeDependencies(root),directories=new Set(['locales','docs','resources','resources/app','src','node_modules',...sourceDirectories.map(file=>'src/'+file)]);
  for(const file of runtimeFiles){
    const sourceFile=path.join(root,'runtime',file),stat=fs.lstatSync(sourceFile);assert.ok(stat.isFile()&&!stat.isSymbolicLink(),'运行时根文件必须是普通文件：'+file);
    expected[file==='electron.exe'?'Free-Rebuild.exe':file]=hash(fs.readFileSync(sourceFile));
  }
  const localeDirectories=[],locales=files(path.join(root,'runtime/locales'),localeDirectories);assert.deepEqual(localeDirectories,[],'语言目录不得含用户缓存或子目录');assert.ok(Object.keys(locales).length>0);
  for(const [file,digest]of Object.entries(locales)){assert.match(file,/^[\w-]+\.pak$/,'语言目录只允许官方.pak文件');expected['locales/'+file]=digest;}
  const metadata={name:'free-rebuild',version:require('../package.json').version,main:'index.cjs'};
  expected['resources/app/package.json']=hash(JSON.stringify(metadata));
  expected['resources/app/index.cjs']=hash("require('../../src/main.cjs');\n");
  for(const [file,digest]of Object.entries(source))expected['src/'+file]=digest;
  const dependencyFiles={};
  for(const item of plan.packages){
    directories.add(item.location);for(const local of item.directories)directories.add(item.location+'/'+slash(local));
    for(const local of item.files){const file=item.location+'/'+slash(local);dependencyFiles[file]=hash(fs.readFileSync(path.join(item.directory,local)));expected[file]=dependencyFiles[file];}
  }
  expected['README.md']=hash(fs.readFileSync(path.join(root,'scripts/package-readme.md')));
  expected['docs/source-provenance.md']=hash(fs.readFileSync(path.join(root,'scripts/package-source-provenance.md')));
  expected['启动.bat']=hash('@echo off\r\ncd /d "%~dp0"\r\nstart "" "Free-Rebuild.exe"\r\n');
  const signal=expectedSignal(expected,directories);
  for(const file of Object.keys(expected)){let directory=path.posix.dirname(file);while(directory!=='.'){directories.add(directory);directory=path.posix.dirname(directory);}}
  return {version:metadata.version,electron:fs.readFileSync(path.join(root,'runtime/version'),'utf8').trim(),signal,sourceCount:Object.keys(source).length,dependencyFileCount:Object.keys(dependencyFiles).length,dependencies:plan.packages.map(({name,version,location})=>({name,version,location})),inputs:{'package.json':hash(fs.readFileSync(path.join(root,'package.json'))),'package-lock.json':hash(fs.readFileSync(path.join(root,'package-lock.json')))},source:Object.fromEntries(Object.entries(source).map(([file,digest])=>['src/'+file,digest])),dependencyFiles,directories:[...directories].sort(),files:expected};
}
function verifyPayload(target,manifest){
  assert.ok(fs.statSync(path.join(target,'Free-Rebuild.exe')).isFile(),'必须显式指定本次便携候选目录');
  for(const name of ['data','evidence','tests','scripts','output','.git','.env'])assert.equal(fs.existsSync(path.join(target,name)),false,'交付目录混入非运行内容：'+name);
  const directories=[],actual=files(target,directories);assert.deepEqual(directories.sort(),manifest.directories,'便携包目录集合必须精确匹配白名单，拒绝空缓存或用户目录');
  assert.deepEqual(Object.keys(actual).sort(),Object.keys(manifest.files).sort(),'便携包文件集合必须精确匹配当前源码、锁定运行依赖和运行时');
  for(const [file,digest]of Object.entries(manifest.files))assert.equal(actual[file],digest,'便携包内容与冻结输入不同：'+file);
  return actual;
}
function expectedInstallerPayload(target){
  const manifest=expectedPayload(),helper=require('../scripts/installer/manage.cjs');
  manifest.files['_installer/manage.cjs']=hash(fs.readFileSync(path.join(root,'scripts/installer/manage.cjs')));
  manifest.directories.push('_installer');manifest.directories.sort();
  const bytes=fs.readFileSync(path.join(target,helper.MANIFEST)),raw=JSON.parse(bytes),installed=helper.parseManifest(bytes);
  assert.deepEqual(Object.keys(raw).sort(),['schema','product','version','files'].sort(),'安装清单不得夹带其他元数据');
  assert.equal(installed.version,manifest.version);assert.equal(installed.product,'free-rebuild-local');
  assert.equal(installed.files.length,Object.keys(manifest.files).length);
  for(const file of raw.files)assert.deepEqual(Object.keys(file).sort(),['path','size','sha256'].sort());
  assert.deepEqual(Object.fromEntries(installed.files.map(file=>[file.path,file.sha256])),manifest.files,'安装清单必须精确匹配独立运行白名单及当前helper');
  for(const file of installed.files)assert.equal(file.size,fs.statSync(path.join(target,...file.path.split('/'))).size);
  manifest.files[helper.MANIFEST]=hash(bytes);manifest.installerPayload=true;
  return manifest;
}
async function main(){
  assert.ok(process.argv[2],'用法：node tests/package.cjs <本次新建的载荷目录> [--installer-payload]');
  const target=fs.realpathSync(path.resolve(process.argv[2])),base=path.join(root,'output/package');fs.mkdirSync(base,{recursive:true});
  const output=fs.mkdtempSync(path.join(base,'run-')),installerPayload=process.argv.includes('--installer-payload'),expected=()=>installerPayload?expectedInstallerPayload(target):expectedPayload(),manifest=expected(),manifestFile=path.join(output,'payload-manifest.json'),reportFile=path.join(output,'package-results.json');
  const report={passed:false,target,output,sourceCount:manifest.sourceCount,dependencyCount:manifest.dependencies.length,dependencyFileCount:manifest.dependencyFileCount,manifestFile,installerPayload,originalExecuted:false,realDataTouched:false};
  try{
    verifyPayload(target,manifest);
    const temp=fs.realpathSync(os.tmpdir());assert.equal(within(root,temp),false,'系统Temp必须在仓库外');
    const external=fs.mkdtempSync(path.join(temp,'free-package-')),candidate=path.join(external,'candidate'),cwd=path.join(external,'cwd');fs.mkdirSync(cwd);
    fs.cpSync(target,candidate,{recursive:true,errorOnExist:true,force:false});verifyPayload(candidate,manifest);
    Object.assign(report,{external,candidate,cwd,profile:path.join(external,'fixture-data')});
    fs.writeFileSync(manifestFile,JSON.stringify({...manifest,sourceRoot:root,target,candidate,external,cwd,profile:report.profile},null,2));
    const result=spawnSync(process.execPath,[path.join(__dirname,'package-runtime.cjs'),manifestFile,path.join(output,'runtime-results.json')],{cwd,env:cleanEnvironment(),stdio:'inherit',windowsHide:true,timeout:manifest.signal?270000:120000});
    if(result.error)throw result.error;
    assert.equal(result.status,0,'树外便携运行验收失败：'+result.status);
    const runtime=JSON.parse(fs.readFileSync(path.join(output,'runtime-results.json'),'utf8'));assert.equal(runtime.passed,true);
    verifyPayload(target,manifest);assert.deepEqual(expected(),manifest,'打包输入在验收期间变化，必须重新冻结候选');
    for(const [file,digest]of Object.entries({...manifest.source,...manifest.dependencyFiles}))assert.equal(hash(fs.readFileSync(path.join(candidate,file))),digest,'树外运行改写了应用代码或依赖：'+file);
    assert.equal(fs.existsSync(path.join(target,'data')),false);assert.equal(fs.existsSync(path.join(candidate,'data')),false);
    report.passed=true;report.runtime=runtime;
    console.log(`PASS: ${manifest.sourceCount} 个源码文件、${manifest.dependencies.length} 个锁定依赖包/${manifest.dependencyFileCount} 个依赖文件逐项 SHA-256 一致；树外便携程序真实 SOCKS5 HTTP/CONNECT、远端 DNS、错误认证拒绝及正常退出通过。`);
  }catch(error){report.error=error.stack;throw error;}
  finally{fs.writeFileSync(reportFile,JSON.stringify(report,null,2));fs.writeFileSync(path.join(base,'package-results.json'),JSON.stringify({...report,reportFile},null,2));console.log('便携验收报告：'+reportFile);}
}
if(require.main===module)main().catch(error=>{console.error(error.stack);process.exitCode=1;});
module.exports={cleanEnvironment,expectedPayload,verifyPayload,files,within};
