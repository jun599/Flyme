'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {notificationAppId}=require('../src/notification-identity.cjs');
test('通知身份同路径升级稳定，大小写/路径分隔符统一且不同安装与测试路径互不注册',()=>{
  const appId=notificationAppId('D:\\Apps\\Free-Rebuild\\Free-Rebuild.exe');
  assert.match(appId,/^FreeRebuild\.Local\.[0-9a-f]{24}$/);assert.ok(appId.length<=128);
  assert.equal(notificationAppId('d:/apps/free-rebuild/./Free-Rebuild.exe'),appId);
  assert.notEqual(notificationAppId('D:\\free2号\\runtime\\electron.exe'),appId);
  assert.notEqual(notificationAppId('D:\\free2号\\output\\isolated\\Free-Rebuild.exe'),appId);
  for(const value of ['',null,'Free-Rebuild.exe','../Free-Rebuild.exe'])assert.throws(()=>notificationAppId(value),/路径无效/);
});
