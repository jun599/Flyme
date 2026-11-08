'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const threads=require('node:worker_threads'),OriginalWorker=threads.Worker,workerControls=new Map();
const atomicWriterSource=require.resolve('../src/atomic-writer.cjs');
// Inject only assigned public fixture file operations; forward the native
// ready/result protocol unchanged, consuming one private diagnostic message.
function controlledWorker(source){
  const fs=require('node:fs'),path=require('node:path'),{parentPort,workerData}=require('node:worker_threads'),control=workerData.testControl;
  const calls=[],post=parentPort.postMessage.bind(parentPort),descriptors=new Set(),counts={};let writes=0;
  const temporary=file=>typeof file==='string'&&path.dirname(file)===workerData.directory&&file.endsWith('.tmp');
  for(const name of control.durableTrace?['mkdirSync','openSync','writeFileSync','fsyncSync','closeSync','copyFileSync','renameSync']:['mkdirSync','writeFileSync']){
    const original=fs[name];fs[name]=function(...args){
      const scoped=name==='mkdirSync'?args[0]===workerData.directory:name==='copyFileSync'?typeof args[0]==='string'&&path.dirname(args[0])===workerData.directory&&args[1]===args[0]+'.bak':name==='renameSync'?temporary(args[0])&&args[1]===args[0].slice(0,-4):temporary(args[0])||descriptors.has(args[0]);
      if(!scoped)return Reflect.apply(original,this,args);
      const call={api:name,code:null},number=name==='writeFileSync'?++writes:(counts[name]=(counts[name]||0)+1);calls.push(call);
      try{
        if(name==='writeFileSync'&&number===1&&control.removeAssignedDirectory){fs.unlinkSync(path.join(workerData.directory,'state.json'));fs.unlinkSync(args[0].slice(0,-4));fs.rmdirSync(workerData.directory);}
        const failures=name==='writeFileSync'?control.writeFailures:name==='fsyncSync'?control.fsyncFailures:name==='copyFileSync'?control.copyFailures:undefined;
        const code=name==='mkdirSync'?control.mkdirFailure:failures?.find(value=>value.call===number)?.code;if(code)throw Object.assign(new Error('Public controlled filesystem failure'),{code});
        const result=Reflect.apply(original,this,args);if(name==='openSync')descriptors.add(result);if(name==='closeSync')descriptors.delete(args[0]);return result;
      }
      catch(error){call.code=error.code;throw error;}
    };
  }
  parentPort.postMessage=value=>{if(value?.type==='result')post({atomicWriterTest:control.marker,calls:calls.splice(0)});return post(value);};
  require(source);
}
threads.Worker=class extends OriginalWorker{
  constructor(file,options){
    const control=workerControls.get(options?.workerData?.directory);if(file!==atomicWriterSource||!control)return new OriginalWorker(file,options);
    const bootstrap=path.join(control.parent,'controlled-worker.cjs');fs.writeFileSync(bootstrap,'('+controlledWorker.toString()+')('+JSON.stringify(file)+');\n');
    super(bootstrap,{...options,workerData:{...options.workerData,testControl:control}});this.control=control;
  }
  emit(event,...args){if(event==='message'&&args[0]?.atomicWriterTest===this.control?.marker){this.control.calls.push(...args[0].calls);return true;}return super.emit(event,...args);}
};
const {AtomicWriter}=require(atomicWriterSource);threads.Worker=OriginalWorker;
const base=path.resolve(process.env.FREE_ATOMIC_TEST_OUTPUT||path.resolve(__dirname,'../output/input-latency-fix-20261101/atomic-writer-tests'));fs.mkdirSync(base,{recursive:true});
const records=[];
function fixture(){const directory=fs.mkdtempSync(path.join(base,'case-')),file=path.join(directory,'state.json'),target=file+'.navigation.json';fs.writeFileSync(file,'Public primary');fs.writeFileSync(target,'Old public navigation');return{directory,file,target,writer:new AtomicWriter(directory)};}
function controlledFixture(options={},missing=false){const parent=fs.mkdtempSync(path.join(base,'controlled-')),directory=path.join(parent,'data'),file=path.join(directory,'translation-cache.json');if(!missing){fs.mkdirSync(directory);fs.writeFileSync(file,'Public old cache');}const control={parent,marker:path.basename(parent),calls:[],...options};workerControls.set(directory,control);return{directory,file,control,writer:new AtomicWriter(directory)};}
test('writer starts lazily, records cold preparation, reuses one worker for multiple files, and closes it',async()=>{
  const {directory,file,target,writer}=fixture(),cache=path.join(directory,'translation-cache.json');assert.equal(writer.worker,null);const cold=await writer.prepare(),worker=writer.worker;
  assert.ok(cold.startupMs>=0);assert.ok(worker);assert.equal((await writer.prepare()).startupMs,cold.startupMs);assert.equal(writer.worker,worker);
  await Promise.all([writer.replace(target,'Public navigation A',{primaryFile:file}),writer.replace(cache,'Public cache A'),writer.replace(target,'Public navigation B',{primaryFile:file}),writer.replace(cache,'Public cache B')]);
  assert.equal(writer.worker,worker);assert.equal(fs.readFileSync(target,'utf8'),'Public navigation B');assert.equal(fs.readFileSync(cache,'utf8'),'Public cache B');assert.equal(fs.readFileSync(file,'utf8'),'Public primary');assert.equal(fs.existsSync(target+'.tmp'),false);assert.equal(fs.existsSync(cache+'.tmp'),false);
  records.push({case:'cold-and-warm',startupMs:cold.startupMs,sequence:writer.sequence});await writer.close();assert.equal(writer.worker,null);await assert.rejects(writer.replace(target,'No write'),error=>error.code==='ATOMIC_WRITER_CLOSED');
});
test('actual worker rejects bad, oversized and non-directory-confined payloads before touching files',async()=>{
  const {directory,file,target,writer}=fixture(),outside=path.join(path.dirname(directory),'outside-prohibited.json');
  for(const body of [null,{},'x'.repeat(64*1024*1024+1)])await assert.rejects(writer.replace(target,body),error=>error.code==='ATOMIC_IO_INPUT');
  for(const selected of ['relative.json',path.join(directory,'nested','file.json'),outside])await assert.rejects(writer.replace(selected,'Prohibited'),error=>error.code==='ATOMIC_IO_INPUT');
  await assert.rejects(writer.replace(target,'Prohibited primary',{primaryFile:outside}),error=>error.code==='ATOMIC_IO_INPUT');
  assert.equal(fs.readFileSync(target,'utf8'),'Old public navigation');assert.equal(fs.readFileSync(file,'utf8'),'Public primary');assert.equal(fs.existsSync(target+'.tmp'),false);assert.equal(fs.existsSync(path.join(directory,'nested')),false);assert.equal(fs.existsSync(outside),false);
  await writer.replace(target,'Valid public retry',{primaryFile:file});assert.equal(fs.readFileSync(target,'utf8'),'Valid public retry');await writer.close();
});

test('JSON snapshots are encoded in the real worker with the same spacing and preserve special text keys',async()=>{
  const {file,target,writer}=fixture(),snapshot=Object.create(null),bucket=Object.create(null);
  bucket.__proto__='public prototype text';bucket.constructor='public constructor text';bucket['你好']='Hello';snapshot['zh->en']=bucket;
  Object.defineProperty(snapshot,'toJSON',{value(){assert.fail('JSON must not be encoded on the main thread');}});
  try{await writer.replaceJSON(target,snapshot);assert.equal(fs.readFileSync(target,'utf8'),JSON.stringify({'zh->en':{...bucket}},null,2));assert.equal(fs.readFileSync(file,'utf8'),'Public primary');assert.equal(fs.existsSync(target+'.tmp'),false);}
  finally{await writer.close();}
});

test('JSON size, encoding and real write failures retain the old file and expose rejection',async()=>{
  const {target,writer}=fixture(),cyclic={};cyclic.self=cyclic;
  try{
    await assert.rejects(writer.replaceJSON(target,{value:'é'.repeat(32*1024*1024)}),error=>error.code==='ATOMIC_JSON_TOO_LARGE');
    await assert.rejects(writer.replaceJSON(target,cyclic),/circular/i);
    assert.equal(fs.readFileSync(target,'utf8'),'Old public navigation');assert.equal(fs.existsSync(target+'.tmp'),false);
    await writer.replaceJSON(target,{valid:'public retry'});assert.equal(fs.readFileSync(target,'utf8'),JSON.stringify({valid:'public retry'},null,2));
  }finally{await writer.close();}
  const failed=controlledFixture({writeFailures:[{call:1,code:'EIO'}]});
  try{await assert.rejects(failed.writer.replaceJSON(failed.file,{candidate:'not committed'}),error=>error.code==='EIO');assert.equal(fs.readFileSync(failed.file,'utf8'),'Public old cache');assert.equal(fs.existsSync(failed.file+'.tmp'),false);}
  finally{await failed.writer.close();}
});

test('durable JSON fsyncs and closes its real worker descriptor before backup and atomic rename',async()=>{
  const {file,control,writer}=controlledFixture({durableTrace:true}),snapshot={text:'公开任务\n"quoted" 🌍',values:[1,true,null]};
  try{
    await writer.replaceJSON(file,snapshot,{durable:true,backup:true,compact:true});
    assert.deepEqual(control.calls.map(value=>[value.api,value.code]),[['openSync',null],['writeFileSync',null],['fsyncSync',null],['closeSync',null],['copyFileSync',null],['renameSync',null]]);
    assert.equal(fs.readFileSync(file,'utf8'),JSON.stringify(snapshot));assert.equal(fs.readFileSync(file+'.bak','utf8'),'Public old cache');assert.equal(fs.existsSync(file+'.tmp'),false);
  }finally{await writer.close();}
});

for(const [stage,options,expected]of [
  ['fsync',{fsyncFailures:[{call:1,code:'EIO'}]},[['openSync',null],['writeFileSync',null],['fsyncSync','EIO'],['closeSync',null]]],
  ['backup copy',{copyFailures:[{call:1,code:'EIO'}]},[['openSync',null],['writeFileSync',null],['fsyncSync',null],['closeSync',null],['copyFileSync','EIO']]]
])test(`durable ${stage} failure rejects without replacing the old target, then permits an explicit retry`,async()=>{
  const {file,control,writer}=controlledFixture({durableTrace:true,...options}),snapshot={candidate:'Public candidate'};
  try{
    await assert.rejects(writer.replaceJSON(file,snapshot,{durable:true,backup:true,compact:true}),error=>error.code==='EIO');
    assert.deepEqual(control.calls.map(value=>[value.api,value.code]),expected);assert.equal(fs.readFileSync(file,'utf8'),'Public old cache');assert.equal(fs.readFileSync(file+'.tmp','utf8'),JSON.stringify(snapshot));assert.equal(fs.existsSync(file+'.bak'),false);
    control.calls.length=0;await writer.replaceJSON(file,snapshot,{durable:true,backup:true,compact:true});
    assert.deepEqual(control.calls.map(value=>[value.api,value.code]),[['openSync',null],['writeFileSync',null],['fsyncSync',null],['closeSync',null],['copyFileSync',null],['renameSync',null]]);
    assert.equal(fs.readFileSync(file,'utf8'),JSON.stringify(snapshot));assert.equal(fs.readFileSync(file+'.bak','utf8'),'Public old cache');assert.equal(fs.existsSync(file+'.tmp'),false);
  }finally{await writer.close();}
});

test('compact real worker JSON remains readable by the production message-job loader',async()=>{
  const {MessageJobs}=require('../src/message-jobs.cjs'),{file,writer}=controlledFixture(),at=1700000000000;
  const job={id:'public-task',accountId:'public-account',ownerId:'1001@c.us',platform:'whatsapp',kind:'broadcast',sendType:'immediately',dailySend:'once',status:'paused',running:false,messageList:['公开文字\n"quoted" 🌍'],mediaList:[],members:[{uid:'123@c.us',status:'waiting'}],membersRecord:[],execTime:at,outTime:at+60000,nextRunAt:at,stepMin:0,stepMax:0,title:'公开任务 🌍',progressUids:['123@c.us'],createdAt:at,updatedAt:at,reasonCode:''};
  let jobs;
  try{
    await writer.replaceJSON(file,{version:1,jobs:[job]},{durable:true,backup:true,compact:true});const encoded=fs.readFileSync(file,'utf8');assert.equal(encoded,JSON.stringify({version:1,jobs:[job]}));
    jobs=new MessageJobs({file,readOnly:true});assert.deepEqual(jobs.snapshot().jobs,[job]);assert.equal(jobs.snapshot().runtime.started,false);assert.equal(fs.readFileSync(file,'utf8'),encoded);
  }finally{if(jobs)await jobs.close();await writer.close();}
});
test('worker creates its assigned directory for cache output with no primary prerequisite',async()=>{
  const parent=fs.mkdtempSync(path.join(base,'parent-')),directory=path.join(parent,'new-cache-directory'),file=path.join(directory,'translation-cache.json'),writer=new AtomicWriter(directory);
  assert.equal(fs.existsSync(directory),false);await writer.replace(file,'Public cache');assert.equal(fs.readFileSync(file,'utf8'),'Public cache');assert.equal(fs.existsSync(file+'.tmp'),false);await writer.close();
});

test('warm writes do not depend on creating their already existing directory',async()=>{
  const {file,control,writer}=controlledFixture({mkdirFailure:'EACCES'});
  try{await writer.replace(file,'Public warm cache');await writer.replace(file,'Public next cache');assert.equal(fs.readFileSync(file,'utf8'),'Public next cache');assert.deepEqual(control.calls.map(value=>value.api),['writeFileSync','writeFileSync']);}
  finally{await writer.close();}
});

test('a missing cache directory uses one ENOENT recovery and the same writer recreates it after deletion',async()=>{
  const {directory,file,control,writer}=controlledFixture({},true);
  try{
    await writer.replace(file,'Public first cache');assert.equal(fs.readFileSync(file,'utf8'),'Public first cache');assert.deepEqual(control.calls.map(value=>[value.api,value.code]),[['writeFileSync','ENOENT'],['mkdirSync',null],['writeFileSync',null]]);
    control.calls.length=0;fs.unlinkSync(file);fs.rmdirSync(directory);await writer.replace(file,'Public recreated cache');assert.equal(fs.readFileSync(file,'utf8'),'Public recreated cache');assert.deepEqual(control.calls.map(value=>[value.api,value.code]),[['writeFileSync','ENOENT'],['mkdirSync',null],['writeFileSync',null]]);
  }finally{await writer.close();}
});

test('only ENOENT retries once; other failures keep the old target and expose the final error',async()=>{
  for(const [options,codes,expectedError]of [
    [{writeFailures:[{call:1,code:'EIO'}],mkdirFailure:'EACCES'},[['writeFileSync','EIO']],'EIO'],
    [{writeFailures:[{call:1,code:'ENOENT'},{call:2,code:'EIO'}]},[['writeFileSync','ENOENT'],['mkdirSync',null],['writeFileSync','EIO']],'EIO'],
    [{writeFailures:[{call:1,code:'ENOENT'}],mkdirFailure:'EACCES'},[['writeFileSync','ENOENT'],['mkdirSync','EACCES']],'EACCES']
  ]){
    const {file,control,writer}=controlledFixture(options);
    try{await assert.rejects(writer.replace(file,'Must not replace'),error=>error.code===expectedError);assert.equal(fs.readFileSync(file,'utf8'),'Public old cache');assert.equal(fs.existsSync(file+'.tmp'),false);assert.deepEqual(control.calls.map(value=>[value.api,value.code]),codes);}
    finally{await writer.close();}
  }
});

test('parent deletion after primary check cannot create an orphan navigation overlay',async()=>{
  const {directory,file,control,writer}=controlledFixture({removeAssignedDirectory:true}),primary=path.join(directory,'state.json');fs.writeFileSync(primary,'Public initial config');
  try{
    await assert.rejects(writer.replace(file,'Must not create an orphan overlay',{primaryFile:primary}),error=>error.code==='ENOENT');
    assert.deepEqual(control.calls.map(value=>[value.api,value.code]),[['writeFileSync','ENOENT'],['mkdirSync',null]]);assert.equal(fs.existsSync(primary),false);assert.equal(fs.existsSync(file),false);assert.equal(fs.existsSync(file+'.tmp'),false);
    fs.writeFileSync(primary,'Public restored config');await writer.replace(file,'Public valid navigation',{primaryFile:primary});assert.equal(fs.readFileSync(file,'utf8'),'Public valid navigation');
  }finally{await writer.close();}
});
test('actual worker primary-stat and temporary-write errors preserve old targets',async()=>{
  for(const stage of ['missing-primary','directory-primary','temporary-directory']){
    const {file,target,writer}=fixture();if(stage==='missing-primary')fs.unlinkSync(file);if(stage==='directory-primary'){fs.unlinkSync(file);fs.mkdirSync(file);}if(stage==='temporary-directory')fs.mkdirSync(target+'.tmp');
    await assert.rejects(writer.replace(target,'Must not replace',{primaryFile:file}));assert.equal(fs.readFileSync(target,'utf8'),'Old public navigation');await writer.close();
  }
});
test('actual worker atomic replacement errors preserve old target and the new temporary file',async()=>{
  const {target,writer}=fixture();fs.unlinkSync(target);fs.mkdirSync(target);fs.writeFileSync(path.join(target,'public-old.txt'),'Old public navigation');
  await assert.rejects(writer.replace(target,'New public candidate'));assert.equal(fs.readFileSync(path.join(target,'public-old.txt'),'utf8'),'Old public navigation');assert.equal(fs.readFileSync(target+'.tmp','utf8'),'New public candidate');await writer.close();
});
test('writer close waits a pending request and terminates only after its result',async()=>{
  const {target,writer}=fixture();await writer.prepare();const pending=writer.replace(target,'Public closing data');
  await Promise.resolve();assert.equal(writer.pending.size,1);const closing=writer.close();assert.equal(writer.close(),closing);await pending;await closing;
  assert.equal(writer.worker,null);assert.equal(fs.readFileSync(target,'utf8'),'Public closing data');
});
test('lost acknowledgment after real disk replacement is explicitly uncertain and never claimed unchanged',async()=>{
  const {target,writer}=fixture();await writer.prepare();const worker=writer.worker,emit=worker.emit.bind(worker);
  worker.emit=(event,...args)=>{if(event==='message'&&args[0]?.type==='result'){worker.terminate();return true;}return emit(event,...args);};
  await assert.rejects(writer.replace(target,'Public write before lost acknowledgment'),error=>error.code==='ATOMIC_IO_UNKNOWN'&&error.uncertain===true);
  assert.equal(fs.readFileSync(target,'utf8'),'Public write before lost acknowledgment');assert.equal(writer.pending.size,0);await assert.rejects(writer.replace(target,'No silent retry'),error=>error.code==='ATOMIC_IO_UNKNOWN');await writer.close();
});
test('unexpected idle worker exit rejects future writes without a synchronous fallback',async()=>{
  const {target,writer}=fixture();await writer.prepare();await writer.worker.terminate();await assert.rejects(writer.replace(target,'No fallback'),error=>error.code==='ATOMIC_WRITER_FAILED'&&error.uncertain===false);assert.equal(fs.readFileSync(target,'utf8'),'Old public navigation');await writer.close();
});
test('pending requests keep a standalone process alive while its completed idle worker permits exit',()=>{
  const {directory,target}=fixture(),source=`const {AtomicWriter}=require(${JSON.stringify(atomicWriterSource)});const writer=new AtomicWriter(${JSON.stringify(directory)});writer.replace(${JSON.stringify(target)},'Public detached worker output').then(()=>process.stdout.write('acknowledged'));`;
  const output=execFileSync(process.execPath,['-e',source],{encoding:'utf8',timeout:10000});assert.equal(output,'acknowledged');assert.equal(fs.readFileSync(target,'utf8'),'Public detached worker output');
});
test.after(()=>fs.writeFileSync(path.join(base,'cold-start.json'),JSON.stringify({at:new Date().toISOString(),records},null,2)+'\n'));
