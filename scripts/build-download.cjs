'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {packageApp}=require('./package.cjs');
const {manifest:signalManifest}=require('../src/signal-component.cjs');
const root=path.resolve(__dirname,'..');
const {version}=require('../package.json');
const current=require('../site/release.json');
async function sha256(file) {
  const hash=createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
function installerFilename(source,releaseVersion) {
  const filename=path.basename(source);
  if (![`Flyme-${releaseVersion}-windows-x64-setup.exe`,`Free-Rebuild-${releaseVersion}-windows-x64-setup.exe`].includes(filename)) throw new Error('安装包文件名必须匹配受支持的品牌与当前版本');
  return filename;
}
async function build() {
  if (!/^\d+\.\d+\.\d+$/.test(version)||current?.version!==version||!/^\d{4}-\d{2}-\d{2}$/.test(current.date)) throw new Error('请先在 site/release.json 填写当前版本及发布日期');
  const args=process.argv.slice(2);
  if (args.length&&!(args.length===2&&args[0]==='--installer')) throw new Error('用法：npm run build:download -- [--installer <已有安装包.exe>]');
  const installer=args.length>0,packageType=installer?'installer':'portable';
  const filename=installer?installerFilename(args[1],version):`Free-${version}-windows-x64.zip`;
  let source,sourceBuild,buildInfo,signalSource,signalFeed;
  const signalFeedDirectory=path.resolve(process.env.FREE_SIGNAL_FEED_DIRECTORY || path.join(root,'runtime/signal-update-feed/v3'));
  if (installer) {
    source=path.resolve(args[1]);sourceBuild=path.join(path.dirname(source),'installer-build.json');
    buildInfo=JSON.parse(fs.readFileSync(sourceBuild,'utf8'));
    if (path.basename(source)!==filename||buildInfo.version!==version||buildInfo.fixture!==false||buildInfo.dataIncluded!==false||path.resolve(buildInfo.artifact)!==source) throw new Error('安装包身份、版本或构建类型不符');
    if (fs.statSync(source).size!==buildInfo.installerSize||await sha256(source)!==buildInfo.installerSha256) throw new Error('安装包与构建记录的长度或 SHA-256 不符');
    if (fs.readFileSync(source+'.sha256','utf8').trim()!==`${buildInfo.installerSha256}  ${filename}`) throw new Error('安装包校验文件不符');
    if (fs.existsSync(path.join(buildInfo.payload,'resources/signal/runtime.json'))) {
      const name=`Flyme-${version}-Signal-source.zip`,file=path.join(path.dirname(source),name);
      signalSource={url:'downloads/'+name,size:fs.statSync(file).size,sha256:await sha256(file)};
      if (fs.existsSync(path.join(buildInfo.payload,'src/signal-component.cjs'))) {
        signalFeed=signalManifest(JSON.parse(fs.readFileSync(path.join(signalFeedDirectory,'latest.json'),'utf8')));
        const record=JSON.parse(fs.readFileSync(path.join(buildInfo.payload,'resources/signal/runtime.json'),'utf8'));
        if (signalFeed.version!==record.upstreamVersion || signalFeed.commit!==record.upstreamCommit)
          throw new Error('Signal 更新清单与安装包内置版本或提交不符');
        const component=path.join(signalFeedDirectory,signalFeed.url);
        if (Object.keys(signalFeed).sort().join(',')!=='arch,commit,platform,protocol,schema,sha256,size,url,version' ||
            fs.statSync(component).size!==signalFeed.size || await sha256(component)!==signalFeed.sha256)
          throw new Error('Signal 更新清单字段或组件大小、校验值不符');
      }
    }
  }
  const output=path.join(root,'release','free-download-'+version);
  if (fs.existsSync(output)) throw new Error('发布目录已存在，请使用新版本号，已有发布不会被覆盖：'+output);
  const publicDir=path.join(output,'public'),downloads=path.join(publicDir,'downloads');
  fs.mkdirSync(downloads,{recursive:true});
  const artifact=path.join(downloads,filename);
  if (installer) {
    fs.copyFileSync(source,artifact);
    fs.copyFileSync(sourceBuild,path.join(output,'installer-build.json'));
    if (signalSource) {
      const name=path.basename(signalSource.url),target=path.join(downloads,name);
      fs.copyFileSync(path.join(path.dirname(source),name),target);
      if (await sha256(target)!==signalSource.sha256) throw new Error('Signal 对应源码复制校验失败');
      fs.writeFileSync(target+'.sha256',signalSource.sha256+'  '+name+'\n');
    }
    if (signalFeed) {
      const destination=path.join(publicDir,'signal','v3');
      fs.mkdirSync(destination,{recursive:true});
      fs.copyFileSync(path.join(signalFeedDirectory,signalFeed.url),path.join(destination,signalFeed.url));
      fs.writeFileSync(path.join(destination,'latest.json'),JSON.stringify(signalFeed,null,2)+'\n');
    }
  } else {
    packageApp(path.join(output,'Free-Rebuild'));
    const packed=spawnSync('tar.exe',['-a','-cf',artifact,'-C',output,'Free-Rebuild'],{stdio:'inherit',windowsHide:true});
    if (packed.error||packed.status!==0) throw new Error('生成 ZIP 失败：'+(packed.error?.message||packed.status));
  }
  const hash=await sha256(artifact),size=fs.statSync(artifact).size;
  if (installer&&(hash!==buildInfo.installerSha256||size!==buildInfo.installerSize)) throw new Error('复制后的安装包与原构建不符');
  fs.writeFileSync(artifact+'.sha256',`${hash}  ${filename}\n`);
  const escape=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const steps=installer?[['下载安装包','获取 Windows 安装程序'],['运行安装','按提示完成当前用户安装'],['启动 Flyme','通过桌面快捷方式打开']]:[['下载文件','获取 Windows ZIP 便携包'],['完整解压','解压到有写入权限的文件夹'],['启动 Flyme','双击 Free-Rebuild.exe']];
  const updates=installer?['在已安装的 Flyme 标题栏点击「重启更新」。','等待下载和校验完成，软件会退出、安装新版并重新启动。','没有该按钮时，从此页下载安装包，从托盘退出旧版后沿用原安装目录升级。']:['从系统托盘右键退出 Flyme，并备份旧版整个文件夹。','下载新版并解压到一个新文件夹，不要直接从 ZIP 内运行。','将旧版的 data 文件夹复制到新版程序旁，再启动新版。'];
  const values={VERSION:escape(version),DATE:escape(current.date),SIZE:(size/1024/1024).toFixed(1),FILENAME:filename,SHA256:hash,
    SIGNAL_SOURCE_LINK:signalSource?`<a href="${signalSource.url}" download>下载 Signal 对应源码</a>`:'',
    PACKAGE_TAG:installer?'安装版':'解压即用',DOWNLOAD_LABEL:installer?'下载 Windows 安装包':'下载 Windows 版',PACKAGE_HINT:installer?'EXE 安装版 · 仅当前用户安装':'ZIP 便携版 · 无需安装 Node.js',
    START_STEPS:steps.map(([title,note],index)=>`<div class="step"><span class="step-number">0${index+1}</span><div><strong>${escape(title)}</strong><p>${escape(note)}</p></div></div>`).join('\n'),
    UPDATE_STEPS:updates.map(note=>`<li>${escape(note)}</li>`).join('\n'),
    UPDATE_NOTE:escape(installer?'安装版直接覆盖升级，无需先卸载，也不用手动复制 data。请使用原来的 Windows 用户；程序仍在运行或文件有冲突时，安装器会明确停止，保留原数据。':'请在同一台电脑、同一个 Windows 用户下迁移，以保留可解密的凭据。当前采用手动下载更新，程序不会自动替换文件。')};
  const html=fs.readFileSync(path.join(root,'site','index.html'),'utf8').replace(/\{\{([A-Z0-9_]+)\}\}/g,(_,key)=>{if (!(key in values)) throw new Error('未知页面变量：'+key);return values[key];});
  fs.writeFileSync(path.join(publicDir,'index.html'),html);
  fs.writeFileSync(path.join(publicDir,'latest.json'),JSON.stringify({version,platform:'win32',arch:'x64',packageType,publishedAt:current.date,url:'downloads/'+filename,size,sha256:hash,updateMode:'manual',signalSource},null,2)+'\n');
  console.log('下载站发布目录：'+publicDir);
  console.log('SHA-256：'+hash);
}
if(require.main===module)build().catch(error=>{console.error(error.message);process.exitCode=1;});
module.exports={installerFilename};
