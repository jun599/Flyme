'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {renameFileSync}=require('./atomic-file.cjs');

const PROFILE_MARKER='.flyme-profile-id';
const PROFILE_PLATFORMS=new Set(['whatsapp','whatsapp-pure','telegram-z','telegram-k']);
const validMarker=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
function confirmedProfileLogin(platform,record){
  if(platform==='telegram-z'||platform==='telegram-k')return record.telegramActivity?.state==='ready';
  if(platform!=='whatsapp'&&platform!=='whatsapp-pure')return false;
  const connection=record.waActivity?.connection;
  return record.pageState?.pageReady===true&&record.pageState.pageReadySource==='application-ui'||
    connection?.source==='platform-native'&&connection.state==='connected'&&connection.nativeState==='CONNECTED';
}
function readMarker(directory){
  if(!fs.lstatSync(directory).isDirectory())throw new Error('资料目录无效');
  fs.opendirSync(directory).closeSync();
  const file=path.join(directory,PROFILE_MARKER),stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!stat)return null;
  if(!stat.isFile()||stat.nlink!==1||stat.size!==36)throw new Error('资料标记无效');
  const value=fs.readFileSync(file,'utf8');
  if(!validMarker(value))throw new Error('资料标记无效');
  return value;
}
function writeProfileMarker(directory,value){
  if(!validMarker(value))throw new Error('账号资料标记格式无效');
  const marker=path.join(directory,PROFILE_MARKER);
  // The host holds the single-instance lock. Publish only a complete marker so
  // interrupted enrollment can safely resume with or without an account entry.
  const temporary=marker+'.tmp-'+randomUUID(),fd=fs.openSync(temporary,'wx');
  try{
    try{fs.writeFileSync(fd,value);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    renameFileSync(temporary,marker);
  }finally{fs.rmSync(temporary,{force:true});}
}
function learnProfileMarker(directory){
  const previous=readMarker(directory);
  if(previous)return previous; // A previous run may have stopped just before committing state.json.
  const value=randomUUID();writeProfileMarker(directory,value);return value;
}
function verifyProfileMarker(directory,expected){
  let actual;
  try{actual=readMarker(directory);}
  catch(cause){
    throw Object.assign(new Error('此账号原有的浏览器资料缺失或无法读取。请恢复原资料目录或其访问权限后刷新窗口。',{cause}),{code:'PROFILE_CONTINUITY_FAILED'});
  }
  if(actual!==expected)throw Object.assign(new Error('此账号的浏览器资料标记缺失或与原目录不符。请恢复原资料目录后刷新窗口。'),{code:'PROFILE_CONTINUITY_FAILED'});
}
module.exports={PROFILE_MARKER,PROFILE_PLATFORMS,validMarker,confirmedProfileLogin,learnProfileMarker,writeProfileMarker,verifyProfileMarker};
