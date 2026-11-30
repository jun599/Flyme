'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { locateInstalledSignalRuntime, hashFile } = require('../../src/signal-runtime.cjs');
const { archiveName, manifest } = require('../../src/signal-component.cjs');

// Only files copied by prepareSignalDistribution can enter an update feed.
const { electronFiles } = require('../package-signal.cjs');
function validateInputs(source) {
  if (!fs.lstatSync(source).isDirectory()) throw Error('Signal 组件源必须是普通目录');
  const files = new Set(['runtime.json','SignalWindowHost.exe','client/resources/app.asar',
    'client/resources/licenses/LICENSE','client/resources/licenses/ACKNOWLEDGMENTS.md',...electronFiles.map(s=>'client/'+s)]);
  for (const entry of fs.readdirSync(source,{recursive:true,withFileTypes:true})) {
    const name = path.relative(source,path.join(entry.parentPath,entry.name)).split(path.sep).join('/');
    if (entry.isDirectory()) continue;
    if (!entry.isFile() || !(files.has(name) || /^client\/locales\/[\w-]+\.pak$/.test(name) ||
        name === 'client/resources/app.asar.unpacked/build/icons/win/icon.ico' ||
        /^client\/resources\/app\.asar\.unpacked\/node_modules\/[\w@+./-]+\.node$/.test(name))) {
      throw Error('Signal 目录中包含未声明的发布文件：' + name);
    }
    files.delete(name);
  }
  if (files.size) throw Error('Signal 组件缺少发行文件：' + [...files].join(', '));
  if (!fs.statSync(path.join(source,'client/locales/en-US.pak')).isFile()) throw Error('缺少 Signal 默认语言包');
}

function buildFeed(sourceDir, outputDir) {
  const source = fs.realpathSync(sourceDir), out = path.resolve(outputDir);
  validateInputs(source);
  const record = JSON.parse(fs.readFileSync(path.join(source,'runtime.json'),'utf8'));
  const version = record.upstreamVersion, commit = record.upstreamCommit;
  const name = archiveName(version);
  locateInstalledSignalRuntime(source,{version,commit}).getRuntime();
  if (out === source || out.startsWith(source + path.sep) || fs.existsSync(out)) throw Error('请使用发行源之外的全新组件输出目录');
  fs.mkdirSync(path.dirname(out),{recursive:true});
  const staging = fs.mkdtempSync(path.join(path.dirname(out),'.signal-feed-'));
  try {
    const archive = path.join(staging,name);
    const script = `
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$source=$env:FLYME_COMPONENT_SOURCE
$zip=[IO.Compression.ZipFile]::Open($env:FLYME_COMPONENT_ZIP,[IO.Compression.ZipArchiveMode]::Create)
try {
    foreach($file in [IO.Directory]::EnumerateFiles($source,'*',[IO.SearchOption]::AllDirectories)) {
        $name=$file.Substring($source.Length+1).Replace('\\','/')
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$file,$name,[IO.Compression.CompressionLevel]::Optimal)
    }
} finally { $zip.Dispose() }
`;
    const powershell = path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
    execFileSync(powershell,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{
      windowsHide:true,env:{...process.env,FLYME_COMPONENT_SOURCE:source,FLYME_COMPONENT_ZIP:archive}
    });
    const latest = manifest({schema:1,platform:'win32',arch:'x64',protocol:3,version,commit,url:name,
      size:fs.statSync(archive).size,sha256:hashFile(archive)});
    fs.writeFileSync(path.join(staging,'latest.json'),JSON.stringify(latest,null,2)+'\n',{flag:'wx'});
    fs.renameSync(staging,out);
    return latest;
  } finally { if(fs.existsSync(staging))fs.rmSync(staging,{recursive:true,force:true}); }
}
if (require.main === module) {
  if(process.argv.length!==4) throw Error('Usage: node scripts/signal/build-component.cjs <resources/signal> <new-feed-directory>');
  console.log(JSON.stringify(buildFeed(process.argv[2],process.argv[3]),null,2));
}
module.exports={buildFeed};
