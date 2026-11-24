'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
function build(output){
  if(process.platform!=='win32')throw Error('Signal 窗口嵌入仅支持 Windows');
  const source=path.resolve(__dirname,'../../integrations/signal/windows');
  const framework=path.join(process.env.WINDIR||'C:/Windows','Microsoft.NET/Framework64/v4.0.30319');
  const compiler=path.join(framework,'csc.exe');
  if(!fs.existsSync(compiler))throw Error('缺少 Windows .NET Framework C# 编译器，未生成窗口组件');
  output=path.resolve(output);fs.mkdirSync(output,{recursive:true});
  const executable=path.join(output,'SignalWindowHost.exe');
  const result=spawnSync(compiler,['/nologo','/target:exe','/platform:x64','/optimize+','/out:'+executable,'/reference:'+path.join(framework,'System.Web.Extensions.dll'),'/win32manifest:'+path.join(source,'WindowHost.manifest'),path.join(source,'WindowHost.cs')],{encoding:'utf8',windowsHide:true});
  if(result.error)throw result.error;
  if(result.status!==0)throw Error('Signal 窗口组件编译失败：'+result.stdout+result.stderr);
  return executable;
}
if(require.main===module){try{if(!process.argv[2])throw Error('请指定输出目录');console.log(build(process.argv[2]));}catch(error){console.error(error.message);process.exitCode=1;}}
module.exports={build};
