'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {LocalDiagnostics,normalizeGuestDiagnostics,MAX_LOG_BYTES}=require('../src/diagnostics.cjs');
const base=path.resolve(__dirname,'../output/tests');fs.mkdirSync(base,{recursive:true});
const guest={adapter:'demo',supported:true,canRead:true,canCompose:true,conversationType:'unknown',hasStableConversation:false,translatedCount:2,pendingCount:0,observedNewMessages:3,events:[{at:42,kind:'incoming-error',code:'translation-failed'}]};
test('诊断白名单丢弃页面/存储/正文/密钥等额外数据并拒绝无效边界',()=>{
  const raw={...guest,html:'private-chat',apiKey:'private-key',events:[{...guest.events[0],text:'private-message',url:'https://secret.test/?key=private-key'}]};
  assert.deepEqual(normalizeGuestDiagnostics(raw),guest);
  for(const override of [{events:Array(101).fill(guest.events[0])},{pendingCount:-1},{adapter:'private-key'},{events:[{at:42,kind:'incoming-error',code:'private-key'}]}])assert.throws(()=>normalizeGuestDiagnostics({...guest,...override}));
});
test('真实日志写盘到独立目录，限额轮转与账号文件安全命名，保留无关数据',t=>{
  const dir=fs.mkdtempSync(path.join(base,'diagnostics-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const logger=new LocalDiagnostics(dir);assert.equal(logger.record('warn','page-load-failed','account-a','-105'),true);
  const file=logger.writeSnapshot({account:{id:'account-a',platform:'demo',name:'private-name',url:'private-url',zoomLevel:110,proxy:{password:'private-password'}},runtime:{electron:'44.4.3',chrome:'152.0.1',node:'24.21.0',version:'0.1.1',dataDir:'private-path'},guest,collection:'complete'});
  assert.equal(file.directory,path.join(dir,'logs'));const raw=fs.readFileSync(file.snapshotPath,'utf8');assert.ok(!raw.includes('private-'));assert.deepEqual(JSON.parse(raw).guest,guest);
  assert.throws(()=>logger.writeSnapshot({account:{id:'../escape',platform:'demo'},collection:'not-open'}),/标识/);
  fs.writeFileSync(path.join(dir,'keep.txt'),'keep');fs.writeFileSync(path.join(logger.directory,'main.log'),'x'.repeat(MAX_LOG_BYTES));assert.equal(logger.record('warn','guest-exited','account-a','crashed'),true);assert.ok(fs.existsSync(path.join(logger.directory,'main.log.1')));assert.equal(fs.readFileSync(path.join(dir,'keep.txt'),'utf8'),'keep');
});
test('日志写盘失败提供真实失败状态和抛错，不报告已成功导出',t=>{
  const dir=fs.mkdtempSync(path.join(base,'diagnostics-fail-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.writeFileSync(path.join(dir,'logs'),'fixture blocking directory');const logger=new LocalDiagnostics(dir);
  assert.equal(logger.record('warn','collection-incomplete','account-a','unavailable'),false);assert.equal(logger.healthy,false);assert.ok(logger.lastErrorCode);
  assert.throws(()=>logger.writeSnapshot({account:{id:'account-a',platform:'demo'},collection:'not-open'}));
});

test('通知失败日志接受固定HRESULT码，丢弃自由文本错误',t=>{
  const dir=fs.mkdtempSync(path.join(base,'notification-log-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const logger=new LocalDiagnostics(dir);assert.equal(logger.record('warn','notification-failed','account-a','HRESULT_803E0114'),true);
  assert.equal(logger.recent[0].code,'HRESULT_803E0114');assert.equal(logger.record('warn','notification-failed','account-a','private-key'),true);
  const raw=fs.readFileSync(path.join(logger.directory,'main.log'),'utf8');assert.equal(raw.includes('private-key'),false);assert.equal(logger.recent[1].code,'UNAVAILABLE');
});

test('后台失败日志使用实际调度事件与固定超时代码，不使错误回调自身抛错',t=>{
  const dir=fs.mkdtempSync(path.join(base,'background-log-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const logger=new LocalDiagnostics(dir);assert.equal(logger.record('warn','background-view-failed','account-a','BACKGROUND_VIEW_TIMEOUT'),true);
  assert.equal(logger.recent[0].event,'background-view-failed');assert.equal(logger.recent[0].code,'BACKGROUND_VIEW_TIMEOUT');
});

test('操作scope只记录自身正安全整数ID，拒绝隐式转换、继承值与getter',t=>{
  const dir=fs.mkdtempSync(path.join(base,'operation-scope-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const logger=new LocalDiagnostics(dir);
  assert.equal(logger.record('info','app-operation-stale-failure','account-a','PUBLIC_FAILURE',{operationId:1,viewId:Number.MAX_SAFE_INTEGER}),true);
  assert.equal(logger.recent[0].operationId,1);assert.equal(logger.recent[0].viewId,Number.MAX_SAFE_INTEGER);
  for(const value of [undefined,null,0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,'17',17n,{valueOf(){throw new Error('Must not coerce scope');}}]){
    assert.equal(logger.record('warn','proxy-cleanup-failed','account-a','UNAVAILABLE',{operationId:value,viewId:value}),true);
    assert.equal(Object.hasOwn(logger.recent.at(-1),'operationId'),false);assert.equal(Object.hasOwn(logger.recent.at(-1),'viewId'),false);
  }
  let read=0;const getterScope=Object.create({operationId:41,viewId:42});
  Object.defineProperty(getterScope,'operationId',{get(){read++;throw new Error('Must not evaluate scope getter');}});
  assert.equal(logger.record('error','app-operation-failed','account-a','UNAVAILABLE',getterScope),true);assert.equal(read,0);
  assert.equal(Object.hasOwn(logger.recent.at(-1),'operationId'),false);assert.equal(Object.hasOwn(logger.recent.at(-1),'viewId'),false);
});

test('scope日志及快照丢弃record、创建scope、URL、错误文本和凭据等附加数据',t=>{
  const dir=fs.mkdtempSync(path.join(base,'operation-scope-privacy-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const logger=new LocalDiagnostics(dir),scope={operationId:7,viewId:11,record:{html:'private-dom'},creationScope:{token:'private-token'},message:'private-error-text',url:'https://private-url.test/?key=private-key',proxy:{password:'private-proxy-password'},apiKey:'private-api-key'};
  assert.equal(logger.record('error','app-operation-failed','account-a','PUBLIC_FAILURE',scope),true);
  assert.deepEqual(Object.keys(logger.recent[0]).sort(),['at','level','event','accountId','code','operationId','viewId'].sort());
  const exported=logger.writeSnapshot({account:{id:'account-a',platform:'demo'},runtime:{node:'24.0.0'},guest,collection:'complete'});
  const log=fs.readFileSync(path.join(logger.directory,'main.log'),'utf8'),snapshot=fs.readFileSync(exported.snapshotPath,'utf8');
  assert.equal(log.includes('private-'),false);assert.equal(snapshot.includes('private-'),false);
  const entry=JSON.parse(snapshot).hostEvents[0];assert.equal(entry.operationId,7);assert.equal(entry.viewId,11);
});
