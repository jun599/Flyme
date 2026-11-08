'use strict';
const path=require('node:path'),{createHash}=require('node:crypto');
// Stable for upgrades at the same executable path; isolated test/dev copies
// cannot register their toast activator against an installed user's identity.
function notificationAppId(execPath) {
  if(typeof execPath!=='string'||!path.win32.isAbsolute(execPath))throw Error('通知程序路径无效');
  const normalized=path.win32.normalize(execPath).toLowerCase();
  return 'FreeRebuild.Local.'+createHash('sha256').update(normalized).digest('hex').slice(0,24);
}
function notificationFailureCode(error,fallback='UNAVAILABLE') {
  const match=String(error?.message??error??'').match(/HRESULT:\s*(-?\d{1,11})\)/);
  if(match){const value=Number(match[1]);if(Number.isInteger(value)&&value>=-2147483648&&value<=4294967295)return 'HRESULT_'+(value>>>0).toString(16).toUpperCase().padStart(8,'0');}
  return fallback;
}
module.exports={notificationAppId,notificationFailureCode};
