'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {AppUpdate,FEED,validateLatest}=require('../src/app-update.cjs');
const bytes=Buffer.from('MZ public update fixture'),sha256=crypto.createHash('sha256').update(bytes).digest('hex');
const latest={version:'0.1.35',platform:'win32',arch:'x64',packageType:'installer',url:'downloads/Flyme-0.1.35-windows-x64-setup.exe',size:bytes.length,sha256};
function fixture(t,changes={}){
  fs.mkdirSync(path.join(__dirname,'../output/app-update-tests'),{recursive:true});
  const directory=fs.mkdtempSync(path.join(__dirname,'../output/app-update-tests/run-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const records={requests:[],phases:[],prepared:[],quit:0};
  const update=new AppUpdate({version:'0.1.34',directory,cacheDirectory:path.join(directory,'cache'),supported:true,
    inspect:async()=>{},onState:value=>records.phases.push(value),quit:()=>records.quit++,
    prepare:async value=>{records.prepared.push(value);assert.deepEqual(fs.readFileSync(value.installer),bytes);},
    fetchImpl:async(url,options)=>{records.requests.push({url,options});return url===FEED?Response.json(latest):new Response(bytes,{headers:{'content-length':String(bytes.length)}});},...changes});
  return {update,records,directory};
}
test('update descriptor rejects foreign URLs, package types, versions and unbounded sizes',()=>{
  assert.equal(validateLatest(latest,'0.1.34').newer,true);
  for(const version of ['0.1.35','0.1.36','1.0.0'])assert.equal(validateLatest({...latest,version,url:`downloads/Flyme-${version}-windows-x64-setup.exe`},version).newer,false);
  assert.equal(validateLatest(latest,'0.2.0').newer,false);
  for(const patch of [{url:'https://evil.invalid/app.exe'},{url:'downloads/../app.exe'},{version:'0.1.35;calc'},{version:'01.1.35'},{size:1024**3+1},{size:-1},{sha256:'bad'},{packageType:'portable'},{platform:'darwin'},{arch:'ia32'}])assert.throws(()=>validateLatest({...latest,...patch},'0.1.34'));
});
test('the completed download deadline cannot cancel the installer readiness handshake',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {update,records}=fixture(t,{prepare:async(_plan,{signal})=>{
    t.mock.timers.tick(10*60*1000);
    assert.equal(signal.aborted,false);
  }});
  assert.equal((await update.run()).phase,'installing');
  assert.equal(records.quit,1);
});
test('download verifies exact bytes before handing off; concurrent clicks share one operation',async t=>{
  const {update,records}=fixture(t);const first=update.run();assert.equal(update.run(),first);await first;
  assert.equal(records.quit,1);assert.equal(records.prepared.length,1);assert.equal(records.requests.length,2);
  assert.equal(records.requests[0].url,FEED);assert.equal(records.requests[1].url,'https://104.194.153.247/flyme/'+latest.url);
  for(const request of records.requests){assert.equal(request.options.redirect,'error');assert.equal(request.options.credentials,'omit');}
  assert.deepEqual([...new Set(records.phases.map(p=>p.phase))],['checking','downloading','preparing','installing']);assert.equal(update.snapshot().percent,100);
});
test('equal or older server versions neither download nor quit',async t=>{
  for(const version of ['0.1.34','0.1.33']){
    let requests=0;const {update,records}=fixture(t,{fetchImpl:async()=>{requests++;return Response.json({...latest,version,url:`downloads/Flyme-${version}-windows-x64-setup.exe`});}});
    await update.run();assert.equal(update.snapshot().phase,'current');assert.equal(requests,1);assert.equal(records.quit,0);
  }
});
test('unregistered or unsupported installations cannot initiate downloads',async t=>{
  for(const patch of [{supported:false},{inspect:async()=>{throw Error('registration mismatch');}}]){
    const {update,records}=fixture(t,patch);await assert.rejects(update.run());assert.equal(records.requests.length,0);assert.equal(records.quit,0);
  }
});
test('invalid metadata, truncated files, checksum and header errors leave the app running',async t=>{
  const cases=[
    async()=>new Response('not json'),
    async()=>new Response('x'.repeat(16385)),
    async url=>url===FEED?Response.json(latest):new Response('MZ wrong content'),
    async url=>url===FEED?Response.json(latest):new Response(bytes,{headers:{'content-length':'1'}}),
    async url=>url===FEED?Response.json({...latest,size:2}):new Response(bytes),
    async url=>url===FEED?Response.json({...latest,sha256:'0'.repeat(64)}):new Response(bytes),
    async()=>new Response('',{status:503}),
    async()=>{throw Error('redirect refused');}
  ];
  for(const fetchImpl of cases){const {update,records,directory}=fixture(t,{fetchImpl});await assert.rejects(update.run());assert.equal(records.quit,0);assert.equal(records.prepared.length,0);assert.equal(update.snapshot().phase,'error');if(fs.existsSync(path.join(directory,'cache')))assert.deepEqual(fs.readdirSync(path.join(directory,'cache')),[]);}
});
test('handoff failure does not quit and can be retried after correction',async t=>{
  let fails=true;const {update,records}=fixture(t,{prepare:async()=>{if(fails)throw Error('worker not ready');}});
  await assert.rejects(update.run(),/worker not ready/);assert.equal(records.quit,0);fails=false;await update.run();assert.equal(records.quit,1);
});
test('rejected download headers abort the unread response instead of leaving it open',async t=>{
  let signal;const {update}=fixture(t,{fetchImpl:async(url,options)=>{if(url===FEED)return Response.json(latest);signal=options.signal;return new Response(bytes,{headers:{'content-length':'1'}});}});
  await assert.rejects(update.run(),/长度/);assert.equal(signal.aborted,true);
});
test('closing cancels an active download without installing',async t=>{
  let started;const ready=new Promise(resolve=>{started=resolve;});
  const {update,records}=fixture(t,{fetchImpl:async(url,options)=>{if(url===FEED)return Response.json(latest);started();return new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));}});
  const pending=update.run();await ready;update.close();await assert.rejects(pending,/取消/);assert.equal(records.quit,0);
});
test('a normal close while preparing never commits or quits for installation',async t=>{
  let prepared;const ready=new Promise(resolve=>{prepared=resolve;});let release;const gate=new Promise(resolve=>{release=resolve;});
  const {update,records,directory}=fixture(t,{prepare:async()=>{prepared();await gate;}});const task=update.run();await ready;update.close();release();await assert.rejects(task,/取消/);assert.equal(records.quit,0);assert.deepEqual(fs.readdirSync(path.join(directory,'cache')),[]);
});
test('last update result is consumed once; corrupted evidence remains visible',async t=>{
  const {directory}=fixture(t);const cacheDirectory=path.join(directory,'result-cache');fs.mkdirSync(cacheDirectory);
  const result=path.join(cacheDirectory,'result.json');fs.writeFileSync(result,JSON.stringify({phase:'updated',version:'0.1.35',message:'已更新到 0.1.35'}));
  const options={version:'0.1.35',directory,cacheDirectory,supported:true};assert.equal(new AppUpdate(options).snapshot().phase,'updated');assert.equal(fs.existsSync(result),false);
  fs.writeFileSync(result,'broken');assert.equal(new AppUpdate(options).snapshot().phase,'error');assert.equal(fs.readFileSync(result,'utf8'),'broken');
});

test('abort after readiness waits for real helper cancellation before deleting its job',async t=>{
  let prepared,release;const ready=new Promise(resolve=>{prepared=resolve;}),stopped=new Promise(resolve=>{release=resolve;});let installer,cancelled=0;
  const {update,records}=fixture(t,{prepare:async plan=>{installer=plan.installer;prepared();return {cancel:async()=>{cancelled++;assert.equal(fs.existsSync(installer),true);await stopped;}};}});
  const pending=update.run();await ready;update.close();await new Promise(setImmediate);assert.equal(cancelled,1);assert.equal(fs.existsSync(installer),true);release();await assert.rejects(pending,/取消/);assert.equal(fs.existsSync(path.dirname(installer)),false);assert.equal(records.quit,0);
});

test('unconfirmed helper exit retains the job and exposes the cancellation failure',async t=>{
  let update,installer;
  ({update}=fixture(t,{prepare:async plan=>{installer=plan.installer;update.close();return {cancel:async()=>{throw Error('helper exit unconfirmed');}};}}));
  await assert.rejects(update.run(),/helper exit unconfirmed/);assert.equal(fs.existsSync(installer),true);assert.match(update.snapshot().message,/helper exit unconfirmed/);
});

test('preparation failure with an unconfirmed process preserves its diagnostics and installer',async t=>{
  let installer;const {update,records}=fixture(t,{prepare:async plan=>{installer=plan.installer;throw Object.assign(Error('helper exit unconfirmed'),{preserveUpdateJob:true});}});
  await assert.rejects(update.run(),/helper exit unconfirmed/);assert.equal(fs.existsSync(installer),true);assert.equal(records.quit,0);
});

test('successful commit transfers ownership without cancelling the prepared helper',async t=>{
  let cancelled=0;const {update,records}=fixture(t,{prepare:async()=>({cancel:async()=>{cancelled++;}})});await update.run();assert.equal(cancelled,0);assert.equal(records.quit,1);
});

test('one click starts the helper only after a 125-second Signal shutdown',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout']});
  let finish,started;
  const stopping=new Promise(resolve=>{started=resolve;});
  const {update,records}=fixture(t,{
    pauseClients:()=>{started();return new Promise(resolve=>{finish=resolve;});}
  });
  const result=update.run();
  await Promise.race([stopping,result]);
  assert.equal(records.prepared.length,0);
  t.mock.timers.tick(125000);
  assert.equal(records.quit,0);
  assert.equal(records.prepared.length,0);
  finish();
  assert.equal((await result).phase,'installing');
  assert.equal(records.prepared.length,1);
  assert.equal(records.quit,1);
});

test('failed shutdown, cancellation and helper preparation release paused accounts without committing',async t=>{
  for(const step of ['shutdown','cancel','helper']){
    let resumed=0,helpers=0;
    const {update,records,directory}=fixture(t,{
      pauseClients:async()=>{if(step==='shutdown')throw Error('Signal 退出失败');if(step==='cancel')update.close();},
      resumeClients:async()=>{resumed++;},
      prepare:async()=>{helpers++;throw Error('安装助手失败');}
    });
    await assert.rejects(update.run(),step==='shutdown'?/退出失败/:step==='cancel'?/取消/:/助手失败/);
    assert.equal(resumed,1);
    assert.equal(helpers,step==='helper'?1:0);
    assert.equal(records.quit,0);
    assert.deepEqual(fs.readdirSync(path.join(directory,'cache')),[]);
  }
});
