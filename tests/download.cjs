'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),{version}=require('../package.json');
const output=path.join(root,'release','free-download-'+version),publicDir=path.join(output,'public');
async function sha256(file) {
  const hash=createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
async function main() {
  const latest=JSON.parse(fs.readFileSync(path.join(publicDir,'latest.json'),'utf8'));
  assert.equal(latest.version,version);assert.equal(latest.updateMode,'manual');
  assert.equal(latest.platform,'win32');assert.equal(latest.arch,'x64');
  const names=latest.packageType==='installer'?[`Flyme-${version}-windows-x64-setup.exe`,`Free-Rebuild-${version}-windows-x64-setup.exe`]:[`Free-${version}-windows-x64.zip`];
  assert.ok(names.some(name=>latest.url==='downloads/'+name),'下载URL仅允许受支持品牌和当前版本的固定文件名');
  const zip=path.join(publicDir,latest.url),hash=await sha256(zip);
  assert.equal(hash,latest.sha256);assert.equal(fs.statSync(zip).size,latest.size);
  assert.equal(fs.readFileSync(zip+'.sha256','utf8'),`${hash}  ${path.basename(zip)}\n`);
  const html=fs.readFileSync(path.join(publicDir,'index.html'),'utf8');
  assert.ok(!Object.hasOwn(latest,'notes'),'版本元数据不再发布更新记录');
  assert.ok(!/更新记录|RELEASE NOTES|#updates|id="updates"/.test(html),'下载页不再显示历史记录或对应导航');
  assert.ok(!/\{\{[A-Z_]+\}\}/.test(html));
  assert.ok(html.includes('href="'+latest.url+'"'));assert.ok(html.includes(hash));assert.ok(html.includes('v'+version));
  if (latest.packageType==='installer') {
    const build=JSON.parse(fs.readFileSync(path.join(output,'installer-build.json'),'utf8'));
    assert.equal(build.version,version);assert.equal(build.fixture,false);assert.equal(build.dataIncluded,false);
    assert.equal(build.installerSha256,hash);assert.equal(build.installerSize,latest.size);assert.equal(path.basename(build.artifact),path.basename(zip),'下载名称必须保留原安装器受控文件名');
    assert.equal(await sha256(build.artifact),hash,'发布文件必须与现有安装包完全一致');
    const descriptor=fs.openSync(zip,'r'),header=Buffer.alloc(2);
    try {fs.readSync(descriptor,header,0,2,0);} finally {fs.closeSync(descriptor);}
    assert.equal(header.toString('ascii'),'MZ');
    const helper=require('../scripts/installer/manage.cjs');
    const manifest=helper.readManifest(build.payload,build.manifestSha256);
    assert.equal(manifest.version,version);helper.checkFiles(build.payload,manifest);
    assert.ok(!fs.existsSync(path.join(build.payload,'data')));
    assert.ok(html.includes('EXE 安装版'));assert.ok(html.includes('覆盖升级'));
    assert.ok(!html.includes('ZIP 便携版 · 无需安装 Node.js'));
    const directories=['downloads','index.html','latest.json'];
    const files=[path.basename(zip),path.basename(zip)+'.sha256'];
    if (fs.existsSync(path.join(build.payload,'resources/signal/runtime.json'))) {
      const name=`Flyme-${version}-Signal-source.zip`,local=path.join(publicDir,'downloads',name);
      const sourceHash=await sha256(path.join(path.dirname(build.artifact),name));
      assert.deepEqual(latest.signalSource,{url:'downloads/'+name,size:fs.statSync(local).size,sha256:sourceHash});
      assert.equal(await sha256(local),sourceHash);
      assert.equal(fs.readFileSync(local+'.sha256','utf8'),sourceHash+'  '+name+'\n');
      assert.ok(html.includes('href="downloads/'+name+'"'));
      files.push(name,name+'.sha256');
      if (fs.existsSync(path.join(build.payload,'src/signal-component.cjs'))) {
        assert.deepEqual(fs.readdirSync(path.join(publicDir,'signal')),['v3'],'旧宿主的组件清单和安装包不随本次发布覆写');
        const componentDir=path.join(publicDir,'signal','v3');
        const feed=require('../src/signal-component.cjs').manifest(JSON.parse(fs.readFileSync(path.join(componentDir,'latest.json'),'utf8')));
        const bundled=JSON.parse(fs.readFileSync(path.join(build.payload,'resources/signal/runtime.json'),'utf8'));
        assert.equal(feed.version,bundled.upstreamVersion);assert.equal(feed.commit,bundled.upstreamCommit);
        assert.deepEqual(fs.readdirSync(componentDir).sort(),[feed.url,'latest.json'].sort());
        const archive=path.join(componentDir,feed.url);
        assert.equal(fs.statSync(archive).size,feed.size);assert.equal(await sha256(archive),feed.sha256);
        const compared=spawnSync('python',[path.join(__dirname,'verify-signal-download.py'),archive,path.join(build.payload,helper.MANIFEST)],{encoding:'utf8',windowsHide:true});
        if(compared.error)throw compared.error;
        assert.equal(compared.status,0,compared.stderr);console.log(compared.stdout.trim());
        directories.push('signal');
      }
    }
    assert.deepEqual(fs.readdirSync(publicDir).sort(),directories.sort());
    assert.deepEqual(fs.readdirSync(path.join(publicDir,'downloads')).sort(),files.sort());
    console.log('PASS: 安装版页面、版本、SHA-256、EXE 身份与源安装包完全一致，载荷清单通过且不含本机数据；不替代实际安装验收。');
    return;
  }
  assert.ok(latest.packageType===undefined||latest.packageType==='portable');
  const listed=spawnSync('tar.exe',['-tf',zip],{encoding:'utf8',windowsHide:true});
  assert.equal(listed.status,0,listed.stderr);
  const entries=listed.stdout.trim().split(/\r?\n/);
  assert.ok(entries.includes('Free-Rebuild/Free-Rebuild.exe'));
  assert.ok(entries.every(file=>file.startsWith('Free-Rebuild/')&&!file.includes('..')));
  assert.ok(!entries.some(file=>/\/(data|evidence|output|tests)\//.test(file)||/state\.json|runtime-source\.json|default_app\.asar/.test(file)));
  const metadata=spawnSync('tar.exe',['-xOf',zip,'Free-Rebuild/resources/app/package.json'],{encoding:'utf8',windowsHide:true});
  assert.equal(metadata.status,0,metadata.stderr);assert.equal(JSON.parse(metadata.stdout).version,version);
  async function checkSources(folder='') {
    for (const entry of fs.readdirSync(path.join(root,'src',folder),{withFileTypes:true})) {
      const relative=path.join(folder,entry.name);
      if (entry.isDirectory()) await checkSources(relative);
      else assert.equal(await sha256(path.join(output,'Free-Rebuild','src',relative)),await sha256(path.join(root,'src',relative)),relative+' 不是当前源码');
    }
  }
  await checkSources();
  console.log('PASS: 页面下载链接、版本、ZIP 内容、SHA-256、当前源码一致性及不含本机数据。');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
