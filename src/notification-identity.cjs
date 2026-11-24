'use strict';
const path=require('node:path'),{createHash}=require('node:crypto');
// Stable for upgrades at the same executable path; isolated test/dev copies
// cannot register their toast activator against an installed user's identity.
function notificationAppId(execPath) {
  if(typeof execPath!=='string'||!path.win32.isAbsolute(execPath))throw Error('通知程序路径无效');
  const normalized=path.win32.normalize(execPath).toLowerCase();
  return 'FreeRebuild.Local.'+createHash('sha256').update(normalized).digest('hex').slice(0,24);
}
module.exports={notificationAppId};
