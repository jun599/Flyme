'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {notificationAppId,notificationFailureCode}=require('../src/notification-identity.cjs');
test('通知身份同路径升级稳定，大小写/路径分隔符统一且不同安装与测试路径互不注册',()=>{
  const appId=notificationAppId('D:\\Apps\\Free-Rebuild\\Free-Rebuild.exe');
  assert.match(appId,/^FreeRebuild\.Local\.[0-9a-f]{24}$/);assert.ok(appId.length<=128);
  assert.equal(notificationAppId('d:/apps/free-rebuild/./Free-Rebuild.exe'),appId);
  assert.notEqual(notificationAppId('D:\\free2号\\runtime\\electron.exe'),appId);
  assert.notEqual(notificationAppId('D:\\free2号\\output\\isolated\\Free-Rebuild.exe'),appId);
  for(const value of ['',null,'Free-Rebuild.exe','../Free-Rebuild.exe'])assert.throws(()=>notificationAppId(value),/路径无效/);
});
test('HRESULT只提取数值代码，Windows失败内容及路径不进入反馈',()=>{
  assert.equal(notificationFailureCode('Notification failed (HRESULT: -2143420140)'),'HRESULT_803E0114');
  assert.equal(notificationFailureCode(Error('private C:/user/path and secret (HRESULT: 2151547156)')),'HRESULT_803E0114');
  assert.equal(notificationFailureCode('private raw error'),'UNAVAILABLE');
  assert.equal(notificationFailureCode(null,'NOT_SUPPORTED'),'NOT_SUPPORTED');
  assert.equal(notificationFailureCode('(HRESULT: -99999999999)'),'UNAVAILABLE');
});
