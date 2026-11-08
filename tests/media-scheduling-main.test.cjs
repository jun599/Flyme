'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
function harness(){const scope={mediaTransferTurn:Promise.resolve()};const first=source.indexOf('function scheduleTaskMedia('),last=source.indexOf('async function messagePlatform(',first);assert.ok(first>0&&last>first);vm.runInNewContext(source.slice(first,last),scope);return scope;}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('跨账号媒体只允许一个实际Promise持有上传内存，排队取消不会进入原生或阻塞后项',async()=>{
  const h=harness(),calls=[];let release;const first=h.scheduleTaskMedia(null,()=>{calls.push('first');return new Promise(resolve=>release=resolve);});await flush();
  const cancelled=new AbortController();const second=h.scheduleTaskMedia(cancelled.signal,()=>{calls.push('second');return 'unexpected';}),third=h.scheduleTaskMedia(null,()=>{calls.push('third');return 'third-result';});cancelled.abort();await flush();assert.deepEqual(calls,['first']);
  release('first-result');assert.equal(await first,'first-result');assert.equal((await second).code,'cancelled-before-submit');assert.equal(await third,'third-result');assert.deepEqual(calls,['first','third']);
});
test('已经进入原生的取消不提前释放媒体槽；实际失败结算后下一任务可执行',async()=>{
  const h=harness(),controller=new AbortController(),calls=[];let reject;
  const first=h.scheduleTaskMedia(controller.signal,()=>{calls.push('pending-native');return new Promise((_,no)=>reject=no);});const caught=assert.rejects(first,/public-native-error/);await flush();
  controller.abort();const second=h.scheduleTaskMedia(null,()=>{calls.push('next');return true;});await flush();assert.deepEqual(calls,['pending-native']);reject(Error('public-native-error'));await caught;assert.equal(await second,true);assert.deepEqual(calls,['pending-native','next']);
});
