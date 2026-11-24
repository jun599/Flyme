'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{createRequire}=require('node:module');
// Reuse the inert authored preload fixture; no real browser or account.
function fixture(){const file=path.join(__dirname,'chat-guest-safety.test.cjs'),source=fs.readFileSync(file,'utf8'),scope=vm.createContext({require:createRequire(file),__dirname,console});vm.runInContext(source.slice(0,source.indexOf("test('"))+'\nglobalThis.makeGuest=guest;',scope);return scope.makeGuest();}
test('存活文档只接受匹配旧token的恢复，轮换token并重报当前会话，保留草稿',()=>{
  const g=fixture();g.run(`publicCalls=[];crypto.randomUUID=()=> 'public-renewed-page-token';invalidate=()=>{publicCalls.push('invalidate');pending=null;};clearMessages=()=>publicCalls.push('clear');refreshContext=()=>{publicCalls.push('context');return context;};`);
  g.receive('free:chat:resume',{pageToken:'wrong-token',challenge:'public-resume-challenge'});assert.equal(g.sent.length,0);
  g.receive('free:chat:resume',{pageToken:'node-safety-page-token',challenge:'public-resume-challenge'});
  assert.equal(g.run('pageToken'),'public-renewed-page-token');assert.equal(g.counts.draftReads,0);assert.equal(g.invoked.length,0);
  const ready=g.sent.find(value=>value.channel==='free:chat:ready');assert.equal(ready.payload.resumeChallenge,'public-resume-challenge');assert.equal(ready.payload.pageToken,'public-renewed-page-token');
  assert.ok(g.sent.some(value=>value.channel==='free:chat:context'&&value.payload.conversationId==='unit-peer'));assert.equal(g.run('pending'),null);
  const count=g.sent.length;g.receive('free:chat:resume',{pageToken:'node-safety-page-token',challenge:'public-resume-challenge'});assert.equal(g.sent.length,count);
  g.run('stopped=true');g.receive('free:chat:resume',{pageToken:'public-renewed-page-token',challenge:'another-resume-challenge'});assert.equal(g.sent.length,count);
});

test('恢复ready在途又取消导航时可响应最新挑战，不与宿主token分叉',()=>{
  const g=fixture();g.run(`publicSerial=0;crypto.randomUUID=()=> 'public-renewed-page-'+(++publicSerial);invalidate=()=>{};clearMessages=()=>{};refreshContext=()=>context;`);
  g.receive('free:chat:resume',{pageToken:'node-safety-page-token',challenge:'public-first-challenge'});
  g.receive('free:chat:resume',{pageToken:'node-safety-page-token',challenge:'public-second-challenge'});
  const ready=g.sent.filter(value=>value.channel==='free:chat:ready');assert.equal(ready.length,2);assert.notEqual(ready[0].payload.pageToken,ready[1].payload.pageToken);assert.equal(ready[1].payload.resumeChallenge,'public-second-challenge');
});
