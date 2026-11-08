'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {TranslationCache}=require('../src/translation-cache.cjs');
function location(t){const parent=path.resolve(__dirname,'../output');fs.mkdirSync(parent,{recursive:true});const dir=fs.mkdtempSync(path.join(parent,'free-cache-unit-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return path.join(dir,'transData.json');}
test('译文按语言方向持久化，重开命中且不混淆反方向',t=>{
 const file=location(t),cache=new TranslationCache(file);cache.set('en','zh','Hello','你好');cache.set('zh','en','你好','Hello');
 const reopened=new TranslationCache(file);assert.equal(reopened.get('EN','ZH','Hello'),'你好');assert.equal(reopened.get('zh','en','你好'),'Hello');assert.equal(reopened.get('zh','en','Hello'),undefined);
 assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file,'utf8'))).sort(),['en->zh','zh->en']);
});
test('发送反向缓存可在气泡展示读取原输入，不保存服务密钥或账号字段',t=>{
 const file=location(t),cache=new TranslationCache(file);cache.set('en','zh','Approved English','批准的中文');assert.equal(new TranslationCache(file).get('en','zh','Approved English'),'批准的中文');
 assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{'en->zh':{'Approved English':'批准的中文'}});
});
test('文本原型名不污染其他桶；明确清缓存持久化',t=>{
 const file=location(t),cache=new TranslationCache(file);cache.set('en','zh','__proto__','原型文本');cache.set('en','zh','constructor','构造文本');assert.equal(cache.get('en','zh','__proto__'),'原型文本');assert.equal(cache.get('fr','zh','__proto__'),undefined);
 cache.clear();assert.equal(new TranslationCache(file).get('en','zh','constructor'),undefined);assert.equal(fs.readFileSync(file,'utf8'),'{}');
});
test('损坏缓存保留原件并明确失败，不以空数据覆盖',t=>{
 const file=location(t),broken='{"en->zh":';fs.writeFileSync(file,broken);assert.throws(()=>new TranslationCache(file),/保留原文件/);assert.equal(fs.readFileSync(file,'utf8'),broken);
});
test('保存失败不提交内存结果或冒充持久化成功',t=>{
 const file=location(t),cache=new TranslationCache(file);cache.set('en','zh','Before','之前');fs.mkdirSync(file+'.tmp');
 assert.throws(()=>cache.set('en','zh','After','之后'),/保存失败/);assert.equal(cache.get('en','zh','After'),undefined);assert.equal(new TranslationCache(file).get('en','zh','Before'),'之前');
});

const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};};
test('异步缓存串行保存完整快照，成功前不发布内存且拒绝同步混写',async t=>{
 const file=location(t),cache=new TranslationCache(file),entered=deferred(),release=deferred();t.after(()=>cache.close());
 cache.set('en','zh','Before','之前');const {AtomicWriter}=require('../src/atomic-writer.cjs'),writer=new AtomicWriter(path.dirname(file));cache.writer=writer;cache.ownsWriter=true;
 const original=writer.replaceJSON.bind(writer);let calls=0;writer.replaceJSON=async(...args)=>{if(++calls===1){entered.resolve();await release.promise;}return original(...args);};
 const first=cache.setAsync('en','zh','First','第一');await entered.promise;const second=cache.setAsync('en','zh','Second','第二');
 assert.equal(cache.get('en','zh','First'),undefined);assert.equal(new TranslationCache(file).get('en','zh','First'),undefined);
 assert.throws(()=>cache.set('en','zh','Sync','不允许'),error=>error.code==='CACHE_BUSY');assert.throws(()=>cache.clear(),error=>error.code==='CACHE_BUSY');
 let heartbeat=false;setImmediate(()=>{heartbeat=true;});await new Promise(setImmediate);assert.equal(heartbeat,true);
 release.resolve();await Promise.all([first,second]);const loaded=new TranslationCache(file);assert.equal(loaded.get('en','zh','Before'),'之前');assert.equal(loaded.get('en','zh','First'),'第一');assert.equal(loaded.get('en','zh','Second'),'第二');assert.equal(calls,2);
});
test('真实异步临时写入和rename失败不提交内存，旧文件保留且允许明确重试',async t=>{
 for(const stage of ['write','rename']){
  const file=location(t),cache=new TranslationCache(file);t.after(()=>cache.close());cache.set('en','zh','Before','之前');
  if(stage==='write')fs.mkdirSync(file+'.tmp');else{fs.unlinkSync(file);fs.mkdirSync(file);fs.writeFileSync(path.join(file,'original.txt'),'old directory target');}
  await assert.rejects(cache.setAsync('en','zh','After','之后'),/缓存保存失败/);assert.equal(cache.get('en','zh','After'),undefined);assert.equal(cache.get('en','zh','Before'),'之前');
  if(stage==='write'){assert.equal(new TranslationCache(file).get('en','zh','Before'),'之前');fs.rmdirSync(file+'.tmp');}else{assert.equal(fs.readFileSync(path.join(file,'original.txt'),'utf8'),'old directory target');fs.rmSync(file,{recursive:true});}
  await cache.setAsync('en','zh','After','之后');assert.equal(new TranslationCache(file).get('en','zh','After'),'之后');
 }
});
test('清空排在既有写入之后，随后显式新写入不复活旧内容',async t=>{
 const file=location(t),cache=new TranslationCache(file);t.after(()=>cache.close());
 const first=cache.setAsync('en','zh','Old','旧'),clear=cache.clearAsync(),fresh=cache.setAsync('en','zh','Fresh','新');await Promise.all([first,clear,fresh]);
 assert.equal(cache.get('en','zh','Old'),undefined);const loaded=new TranslationCache(file);assert.equal(loaded.get('en','zh','Old'),undefined);assert.equal(loaded.get('en','zh','Fresh'),'新');
});

test('异步缓存不调用主线程serialize，排队失效项拒绝且后续写入不丢已有条目',async t=>{
 const file=location(t),cache=new TranslationCache(file),entered=deferred(),release=deferred(),{AtomicWriter}=require('../src/atomic-writer.cjs');t.after(()=>cache.close());
 cache.writer=new AtomicWriter(path.dirname(file));cache.ownsWriter=true;cache.serialize=()=>assert.fail('异步缓存不得在主线程序列化');
 const original=cache.writer.replaceJSON.bind(cache.writer);let calls=0,current=true;
 cache.writer.replaceJSON=async(...args)=>{if(++calls===1){entered.resolve();await release.promise;}return original(...args);};
 const first=cache.setAsync('en','zh','First','第一');await entered.promise;
 const stale=cache.setAsync('en','zh','Stale','旧',()=>current),rejected=assert.rejects(stale,/所属页面.*已变化/),fresh=cache.setAsync('en','zh','Fresh','新');
 current=false;release.resolve();await Promise.all([first,rejected,fresh]);assert.equal(calls,2);
 assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{'en->zh':{First:'第一',Fresh:'新'}});assert.equal(cache.get('en','zh','Stale'),undefined);assert.equal(cache.get('en','zh','First'),'第一');assert.equal(cache.get('en','zh','Fresh'),'新');
});
test('flush和close等全部已接收任务并封口，关闭后不重建线程或写入',async t=>{
 const file=location(t),cache=new TranslationCache(file),entered=deferred(),release=deferred(),{AtomicWriter}=require('../src/atomic-writer.cjs');cache.writer=new AtomicWriter(path.dirname(file));cache.ownsWriter=true;
 const original=cache.writer.replaceJSON.bind(cache.writer);cache.writer.replaceJSON=async(...args)=>{entered.resolve();await release.promise;return original(...args);};
 const pending=cache.setAsync('en','zh','Closing','退出保存');await entered.promise;let done=false;const closing=cache.close().then(()=>{done=true;});
 assert.throws(()=>cache.setAsync('en','zh','Late','不允许'),error=>error.code==='CACHE_CLOSED');await new Promise(setImmediate);assert.equal(done,false);release.resolve();await pending;await closing;
 assert.equal(cache.writer.worker,null);assert.equal(new TranslationCache(file).get('en','zh','Closing'),'退出保存');
});
test('真实替换后丢ACK明确标记结果未确定，内存不伪成功且不自动重试',async t=>{
 const file=location(t),cache=new TranslationCache(file),{AtomicWriter}=require('../src/atomic-writer.cjs');cache.writer=new AtomicWriter(path.dirname(file));cache.ownsWriter=true;await cache.writer.prepare();t.after(()=>cache.close());
 const worker=cache.writer.worker,emit=worker.emit.bind(worker);worker.emit=(event,...args)=>{if(event==='message'&&args[0]?.type==='result'){worker.terminate();return true;}return emit(event,...args);};
 await assert.rejects(cache.setAsync('en','zh','Uncertain','磁盘已写'),error=>error.code==='ATOMIC_IO_UNKNOWN'&&error.uncertain===true&&/未确定/.test(error.message));
 assert.equal(cache.get('en','zh','Uncertain'),undefined);assert.equal(new TranslationCache(file).get('en','zh','Uncertain'),'磁盘已写');
 await assert.rejects(cache.setAsync('en','zh','No retry','不重试'),error=>error.code==='ATOMIC_IO_UNKNOWN');
});
