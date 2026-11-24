'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {TaskMediaStore,MAX_FILE_BYTES,MAX_ITEMS,SUPPORTED_EXTENSIONS}=require('../src/task-media-store.cjs');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=','base64');
function harness(t){
  const output=path.resolve(__dirname,'../output/task-media-store-tests');fs.mkdirSync(output,{recursive:true});const root=fs.mkdtempSync(path.join(output,'public-'));
  t.after(()=>{const resolved=path.resolve(root);assert.ok(resolved.startsWith(output+path.sep));fs.rmSync(resolved,{recursive:true,force:true});});
  const directory=path.join(root,'library'),store=new TaskMediaStore({directory}),source=path.join(root,'public.png');fs.writeFileSync(source,png);
  return{root,directory,store,source,draft:()=>store.beginDraft({accountId:'public-account'})};
}
const jobs=mediaList=>({version:1,jobs:[{mediaList}]});
const streamBytes=async stream=>{const chunks=[];for await(const chunk of stream)chunks.push(chunk);return Buffer.concat(chunks);};

test('提交复用身份不读取内容，元数据不匹配被拒绝且stat变化或替换使身份失效',async t=>{
  const h=harness(t),draft=h.draft();await h.store.importFile(draft.draftId,h.source);const ref=h.store.references(draft.draftId)[0],file=h.store.assetPath(ref.assetId);
  h.store.openStream=()=>{throw Error('Identity must not read owned bytes');};
  const original=h.store.submissionIdentity(ref);assert.equal(h.store.submissionIdentity(ref),original);assert.match(original,/^[0-9a-f]{64}$/);assert.equal(original.includes(h.root),false);
  const before=fs.statSync(file),changed=Buffer.from(png);changed[changed.length-1]^=1;fs.writeFileSync(file,changed);
  // Windows can report identical timestamps for immediate same-size writes.
  // This case checks an observed stat change, not a content hash in identity.
  fs.utimesSync(file,before.atime,new Date(before.mtimeMs+1000));assert.notEqual(fs.statSync(file).mtimeMs,before.mtimeMs);
  assert.notEqual(h.store.submissionIdentity(ref),original);
  const previous=h.store.submissionIdentity(ref),next=path.join(h.root,'replacement.png');fs.writeFileSync(next,png);fs.renameSync(next,file);assert.notEqual(h.store.submissionIdentity(ref),previous);
  for(const patch of [{size:ref.size+1},{sha256:'0'.repeat(64)},{name:'other.png'}])assert.throws(()=>h.store.submissionIdentity({...ref,...patch}),/不匹配/);
  fs.unlinkSync(file);assert.throws(()=>h.store.submissionIdentity(ref),/缺失/);fs.linkSync(h.source,file);assert.throws(()=>h.store.submissionIdentity(ref),/自有普通文件/);
});

test('选择器只列可发送扩展，四种图片及三种视频仍可导入',async t=>{
  const h=harness(t),draft=h.draft(),ftyp=brand=>Buffer.concat([Buffer.from([0,0,0,24]),Buffer.from('ftyp'+brand+'000000000000')]);
  assert.deepEqual([...SUPPORTED_EXTENSIONS].sort(),['png','jpg','jpeg','gif','webp','mp4','m4v','mov','webm'].sort());
  // Store header checks are independent from the native decoder/send fixture.
  const files=[['image.png',png],['image.jpg',Buffer.from([255,216,255,0])],['image.gif',Buffer.from('GIF89a public')],['image.webp',Buffer.from('RIFF0000WEBP public')],['video.mp4',ftyp('isom')],['video.mov',ftyp('qt  ')],['video.webm',Buffer.concat([Buffer.from([26,69,223,163]),Buffer.from('webm public')])]];
  for(const [name,bytes]of files){const source=path.join(h.root,name);fs.writeFileSync(source,bytes);const item=(await h.store.importFile(draft.draftId,source)).mediaList.at(-1);assert.equal(item.sendable,true);assert.equal(item.available,true);assert.deepEqual(await streamBytes(h.store.openStream(item.assetId)),bytes);}
});

test('原生选择文件流式复制、摘要和小索引持久化，源文件改变不影响已存资产，重启恢复',async t=>{
  const h=harness(t),draft=h.draft(),added=await h.store.importFile(draft.draftId,h.source),item=added.mediaList[0];
  assert.equal(item.type,'image/png');assert.equal(item.size,png.length);assert.equal(item.sha256,createHash('sha256').update(png).digest('hex'));assert.equal(item.available,true);assert.equal(added.importing,false);
  const refs=h.store.references(draft.draftId),index=fs.readFileSync(path.join(h.directory,'index.json'),'utf8');assert.ok(index.length<1000);assert.equal(index.includes(h.source),false);assert.equal(index.includes('uint8Array'),false);assert.equal(JSON.stringify(added).includes(h.directory),false);
  fs.writeFileSync(h.source,'public source changed');assert.deepEqual(await streamBytes(h.store.openStream(item.assetId)),png);
  h.store.close(draft.draftId);const restart=new TaskMediaStore({directory:h.directory}),restored=restart.beginDraft({accountId:'public-account',mediaList:refs});assert.equal(restored.mediaList[0].available,true);assert.deepEqual(restart.references(restored.draftId),refs);
  assert.deepEqual(await streamBytes(restart.openStream(item.assetId,{start:8,end:15})),png.subarray(8,16));assert.throws(()=>restart.openStream(item.assetId,{start:-1}),/范围/);
});

test('编辑草稿独立于已保存任务，取消不改旧列表；复制任务仍引用时不清理',async t=>{
  const h=harness(t),draft=h.draft();await h.store.importFile(draft.draftId,h.source);const saved=h.store.references(draft.draftId),original=structuredClone(saved),id=saved[0].assetId;h.store.close(draft.draftId);
  const editing=h.store.beginDraft({accountId:'public-account',mediaList:saved});h.store.remove(editing.draftId,editing.mediaList[0].id);assert.deepEqual(saved,original);h.store.close(editing.draftId);
  assert.deepEqual(h.store.collect({jobs:[{mediaList:saved},{mediaList:structuredClone(saved)}]}).removed,[]);assert.ok(fs.existsSync(h.store.assetPath(id)));
  assert.deepEqual(h.store.collect(jobs(saved)).removed,[]);assert.deepEqual(h.store.collect({jobs:[]}).removed,[id]);assert.deepEqual(fs.readFileSync(h.source),png);
});

test('归档媒体快照与旧版已ACK资产阻止GC，未知ID不读取外部路径且最后引用移除才清理',async t=>{
  const h=harness(t),draft=h.draft();for(let index=0;index<3;index++)await h.store.importFile(draft.draftId,h.source);const refs=h.store.references(draft.draftId),files=refs.map(ref=>h.store.assetPath(ref.assetId));h.store.close(draft.draftId);
  const snapshot={jobs:[{mediaList:[],membersRecord:[{mediaList:[refs[0]],members:[]},{members:[{uid:'public-old',attemptId:'public-old-attempt',mediaResults:[{index:0,assetId:refs[1].assetId,status:'submitted',messageId:'42',localUpdateId:'public-old-attempt:0',localUpdateState:'pending'},{index:1,assetId:'Z:/outside-never-read.png',status:'submitted',messageId:'43'}]}]}]}]};
  assert.deepEqual(h.store.collect(snapshot).removed,[refs[2].assetId]);assert.equal(fs.existsSync(files[0]),true);assert.equal(fs.existsSync(files[1]),true);assert.deepEqual(h.store.collect({jobs:[]}).removed.sort(),[refs[0].assetId,refs[1].assetId].sort());assert.deepEqual(fs.readFileSync(h.source),png);
});

test('归档媒体引用不完整时GC拒绝，不把未读历史当无引用而删文件',async t=>{
  const h=harness(t),draft=h.draft();await h.store.importFile(draft.draftId,h.source);const ref=h.store.references(draft.draftId)[0],file=h.store.assetPath(ref.assetId);h.store.close(draft.draftId);
  for(const record of [{mediaList:'bad'},{members:'bad'}])assert.throws(()=>h.store.collect({jobs:[{mediaList:[],membersRecord:[record]}]}),/完整/);assert.equal(fs.existsSync(file),true);
});

test('活动草稿引用阻止清理，删除只改变当前草稿顺序；关闭后仅清自有资产',async t=>{
  const h=harness(t),draft=h.draft();for(let i=0;i<3;i++)await h.store.importFile(draft.draftId,h.source);
  const before=h.store.snapshot(draft.draftId),ids=before.mediaList.map(item=>item.assetId);h.store.remove(draft.draftId,before.mediaList[1].id);
  assert.deepEqual(h.store.snapshot(draft.draftId).mediaList.map(item=>item.assetId),[ids[0],ids[2]]);assert.deepEqual(h.store.collect({jobs:[]}).removed,[ids[1]]);
  const unknown=path.join(h.directory,'assets','keep-user-file.txt');fs.writeFileSync(unknown,'public unrelated');h.store.close(draft.draftId);assert.deepEqual(h.store.collect({jobs:[]}).removed,[ids[0],ids[2]]);assert.equal(fs.readFileSync(unknown,'utf8'),'public unrelated');assert.deepEqual(fs.readFileSync(h.source),png);
});

test('缺失或大小不符明确报告且不以空列表覆盖已保存引用',async t=>{
  const h=harness(t),draft=h.draft(),added=await h.store.importFile(draft.draftId,h.source),item=added.mediaList[0],saved=h.store.references(draft.draftId),file=h.store.assetPath(item.assetId);
  fs.writeFileSync(file,'public truncated');assert.match(h.store.snapshot(draft.draftId).mediaList[0].error,/大小/);assert.throws(()=>h.store.openStream(item.assetId),/大小/);fs.unlinkSync(file);
  const restarted=new TaskMediaStore({directory:h.directory}),restored=restarted.beginDraft({accountId:'public-account',mediaList:saved});assert.equal(restored.mediaList[0].available,false);assert.match(restored.mediaList[0].error,/缺失/);assert.deepEqual(restarted.references(restored.draftId),saved);
});

test('取消、失效及失败导入保留旧稿，不接受晚结果，不删除源文件',async t=>{
  const h=harness(t),draft=h.draft();await h.store.importFile(draft.draftId,h.source);const before=h.store.references(draft.draftId),controller=new AbortController();
  const cancelled=h.store.importFile(draft.draftId,h.source,{signal:controller.signal});controller.abort();await assert.rejects(cancelled,{name:'AbortError'});assert.deepEqual(h.store.references(draft.draftId),before);
  const closed=h.store.importFile(draft.draftId,h.source);h.store.close(draft.draftId);await assert.rejects(closed,{name:'AbortError'});assert.throws(()=>h.store.snapshot(draft.draftId),{name:'AbortError'});
  const fresh=h.draft();assert.notEqual(fresh.draftId,draft.draftId);assert.equal(fresh.mediaList.length,0);await assert.rejects(h.store.importFile(draft.draftId,h.source),{name:'AbortError'});
  assert.deepEqual(fs.readFileSync(h.source),png);assert.deepEqual(fs.readdirSync(path.join(h.directory,'tmp')),[]);assert.equal(fs.readdirSync(path.join(h.directory,'assets')).length,1);
});

test('索引提交失败保留旧草稿和索引，并清除未提交副本',async t=>{
  const h=harness(t),draft=h.draft();await h.store.importFile(draft.draftId,h.source);const before=h.store.references(draft.draftId),index=fs.readFileSync(path.join(h.directory,'index.json'),'utf8'),persist=h.store.persist;
  h.store.persist=()=>{throw new Error('public atomic persistence failure');};await assert.rejects(h.store.importFile(draft.draftId,h.source),/atomic persistence/);h.store.persist=persist;
  assert.deepEqual(h.store.references(draft.draftId),before);assert.equal(fs.readFileSync(path.join(h.directory,'index.json'),'utf8'),index);assert.equal(fs.readdirSync(path.join(h.directory,'assets')).length,1);assert.deepEqual(fs.readdirSync(path.join(h.directory,'tmp')),[]);
  await h.store.importFile(draft.draftId,h.source);assert.equal(h.store.references(draft.draftId).length,2);
});

test('真实10万条metadata索引可重启读取；第100001条提交和导入拒绝且保留旧索引',async t=>{
  const h=harness(t),asset=index=>({assetId:`${index.toString(16).padStart(8,'0')}-0000-4000-8000-000000000000`,name:'a.png',type:'image/png',size:1,sha256:'0'.repeat(64),extension:'.png',createdAt:0});
  // Exercise the actual persisted metadata boundary without creating 100000 media files.
  const entries=Array.from({length:100000},(_,index)=>{const value=asset(index);return[value.assetId,value];}),assets=new Map(entries),indexFile=path.join(h.directory,'index.json');
  h.store.persist(assets);const before=fs.readFileSync(indexFile),restart=new TaskMediaStore({directory:h.directory});assert.equal(restart.assets.size,100000);assert.ok(before.length<32*1024*1024);
  const extra=asset(100000);assets.set(extra.assetId,extra);assert.throws(()=>h.store.persist(assets),/100000/);assert.deepEqual(fs.readFileSync(indexFile),before);
  const draft=restart.beginDraft({accountId:'public-account'});await assert.rejects(restart.importFile(draft.draftId,h.source),/100000/);assert.deepEqual(restart.references(draft.draftId),[]);assert.deepEqual(fs.readdirSync(path.join(h.directory,'assets')),[]);assert.deepEqual(fs.readdirSync(path.join(h.directory,'tmp')),[]);assert.deepEqual(fs.readFileSync(indexFile),before);
  const invalid=JSON.stringify({version:1,assets:[...assets.values()]});fs.writeFileSync(indexFile,invalid);assert.throws(()=>new TaskMediaStore({directory:h.directory}),/索引格式无效/);assert.equal(fs.readFileSync(indexFile,'utf8'),invalid);
});

test('导入失败及close取消后清理再失败仍保留主错误，不假成功且释放在途状态',async t=>{
  const h=harness(t),draft=h.draft(),bad=path.join(h.root,'bad.png');fs.writeFileSync(bad,'public invalid PNG');const unlink=h.store.unlinkOwned;
  h.store.unlinkOwned=()=>{throw new Error('public cleanup failure');};
  await assert.rejects(h.store.importFile(draft.draftId,bad),error=>/内容与文件类型/.test(error.message)&&error.cleanupFailed===true);assert.equal(h.store.snapshot(draft.draftId).importing,false);assert.equal(h.store.inflight.size,0);assert.deepEqual(h.store.references(draft.draftId),[]);
  const pending=h.store.importFile(draft.draftId,h.source);h.store.close(draft.draftId);await assert.rejects(pending,error=>error.name==='AbortError'&&error.cleanupFailed===true);assert.equal(h.store.inflight.size,0);assert.equal(h.store.drafts.has(draft.draftId),false);
  h.store.unlinkOwned=unlink;assert.ok(h.store.collect({jobs:[]}).temporaryRemoved>=1);assert.deepEqual(fs.readFileSync(h.source),png);
});

test('类型、扩展、路径、大小、UUID及引用元数据均严格校验，错误保留草稿',async t=>{
  const h=harness(t),draft=h.draft();await h.store.importFile(draft.draftId,h.source);const saved=h.store.references(draft.draftId),ref=saved[0];
  for(const name of ['bad.svg','bad.exe','bad.png','bad.webm']){const file=path.join(h.root,name);fs.writeFileSync(file,'<html>public invalid data</html>');await assert.rejects(h.store.importFile(draft.draftId,file),/格式|类型|仅支持/);}
  const large=path.join(h.root,'large.png'),fd=fs.openSync(large,'wx');fs.ftruncateSync(fd,MAX_FILE_BYTES+1);fs.closeSync(fd);await assert.rejects(h.store.importFile(draft.draftId,large),/100MiB/);
  for(const source of ['relative.png','bad\0.png',h.store.assetPath(ref.assetId)])await assert.rejects(h.store.importFile(draft.draftId,source),/绝对路径|内部/);
  for(const patch of [{id:'../../public'},{assetId:'../../public'},{sha256:'abc'},{size:0},{size:MAX_FILE_BYTES+1},{type:'text/html'},{name:'../public.png'},{localPath:h.source},{width:1}])assert.throws(()=>h.store.beginDraft({accountId:'public-account',mediaList:[{...ref,...patch}]}),/无效|字段/);
  assert.deepEqual(h.store.references(draft.draftId),saved);assert.throws(()=>h.store.assetPath('../public'),/ID/);assert.throws(()=>h.store.collect(undefined),/完整/);assert.throws(()=>h.store.collect({jobs:[{}]}),/完整/);
});

test('100MiB恰好允许，复制期间事件循环继续运行且JSON无二进制',async t=>{
  const h=harness(t),draft=h.draft(),large=path.join(h.root,'public-limit.png'),fd=fs.openSync(large,'wx');fs.writeSync(fd,png);fs.ftruncateSync(fd,MAX_FILE_BYTES);fs.closeSync(fd);
  let ticks=0;const timer=setInterval(()=>ticks++,1);let result;try{result=await h.store.importFile(draft.draftId,large);}finally{clearInterval(timer);}
  assert.equal(result.mediaList[0].size,MAX_FILE_BYTES);assert.ok(ticks>0);assert.ok(fs.statSync(path.join(h.directory,'index.json')).size<1000);assert.equal(fs.statSync(large).size,MAX_FILE_BYTES);
});

test('不支持发送的格式在复制前拒绝，历史资产仍可加载预览和保留引用',async t=>{
  const h=harness(t),draft=h.draft(),ftyp=brand=>Buffer.concat([Buffer.from([0,0,0,24]),Buffer.from('ftyp'+brand+'000000000000')]);
  // Historical public header fixtures exercise preservation, not native decoding.
  const fixtures=[['public.tif',Buffer.from([73,73,42,0,8,0,0,0]),'image/tiff'],['public.tiff',Buffer.from([77,77,0,42,0,0,0,8]),'image/tiff'],['public.heic',ftyp('heic'),'image/heic'],['public.heif',ftyp('mif1'),'image/heif'],['public.avi',Buffer.from('RIFF0000AVI public fixture'),'video/x-msvideo'],['public.mkv',Buffer.concat([Buffer.from([26,69,223,163]),Buffer.from('matroska public fixture')]),'video/x-matroska'],['public.3gp',ftyp('3gp5'),'video/3gpp'],['public.3g2',ftyp('3g2a'),'video/3gpp2'],['public.svg',Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>throw Error("never executed")</script></svg>'),'image/svg+xml']];
  fixtures.push(['public.bmp',Buffer.from('BM public old image'),'image/bmp'],['public.avif',ftyp('avif'),'image/avif'],['public.ico',Buffer.from([0,0,1,0,1,0,1,1]),'image/vnd.microsoft.icon']);
  const assets=new Map(),refs=[];
  for(const [name,bytes,type]of fixtures){
    const source=path.join(h.root,name);fs.writeFileSync(source,bytes);
    await assert.rejects(h.store.importFile(draft.draftId,source),/格式暂不支持发送.*PNG\/JPEG\/GIF\/WebP/);
    assert.deepEqual(h.store.references(draft.draftId),[]);assert.equal(h.store.assets.size,0);assert.deepEqual(fs.readdirSync(h.store.tempDirectory),[]);
    const assetId=randomUUID(),sha256=createHash('sha256').update(bytes).digest('hex'),extension=path.extname(name);
    assets.set(assetId,{assetId,name,type,size:bytes.length,sha256,extension,createdAt:1});
    fs.writeFileSync(path.join(h.store.assetDirectory,assetId+extension),bytes);refs.push({id:randomUUID(),assetId,name,type,size:bytes.length,sha256});
  }
  h.store.persist(assets);h.store.close(draft.draftId);
  const restart=new TaskMediaStore({directory:h.directory}),restored=restart.beginDraft({accountId:'public-account',mediaList:refs});
  for(const item of restored.mediaList){assert.equal(item.available,true);assert.equal(item.sendable,false);assert.equal(item.error,'');assert.equal(item.previewable,['image/bmp','image/avif','image/vnd.microsoft.icon'].includes(item.type));const bytes=fixtures.find(([name])=>name===item.name)[1];assert.deepEqual(await streamBytes(restart.openStream(item.assetId)),bytes);}
  assert.deepEqual(restart.references(restored.draftId),refs);assert.deepEqual(restart.collect({jobs:[{mediaList:refs}]}).removed,[]);
  assert.equal((await restart.importFile(restored.draftId,h.source)).mediaList.at(-1).sendable,true);
});

test('同草稿单次导入保证append顺序，在途不能保存或误清临时文件',async t=>{
  const h=harness(t),draft=h.draft(),large=path.join(h.root,'public-pending.png'),fd=fs.openSync(large,'wx');fs.writeSync(fd,png);fs.ftruncateSync(fd,MAX_FILE_BYTES);fs.closeSync(fd);
  const first=h.store.importFile(draft.draftId,large);assert.equal(h.store.snapshot(draft.draftId).importing,true);assert.throws(()=>h.store.references(draft.draftId),/仍在导入/);await assert.rejects(h.store.importFile(draft.draftId,h.source),/仍在导入/);assert.equal(h.store.collect({jobs:[]}).temporaryRemoved,0);await first;
  await h.store.importFile(draft.draftId,h.source);assert.deepEqual(h.store.references(draft.draftId).map(ref=>ref.name),['public-pending.png','public.png']);
});

test('旧任务元数据仅作为不可预览兼容引用保留，不读取路径或泄露bytes',t=>{
  const h=harness(t),legacy={id:'public-old',name:'public old.png',type:'image/png',size:3,src:'file:///public/not-read.png',path:'Z:\\not-read.png',uint8Array:{0:1,1:2,2:3},width:2,height:3},draft=h.store.beginDraft({accountId:'public-account',mediaList:[legacy]});
  assert.equal(draft.mediaList[0].legacy,true);assert.equal(draft.mediaList[0].available,false);assert.match(draft.mediaList[0].error,/旧媒体/);assert.equal(JSON.stringify(draft).includes('not-read'),false);assert.equal(JSON.stringify(draft).includes('uint8Array'),false);assert.deepEqual(h.store.references(draft.draftId),[legacy]);
  h.store.remove(draft.draftId,draft.mediaList[0].id);assert.deepEqual(h.store.references(draft.draftId),[]);assert.equal(legacy.id,'public-old');
});

test('坏索引及篡改元数据保留原件，不以空索引覆盖',t=>{
  const h=harness(t),index=path.join(h.directory,'index.json');for(const text of ['not json',JSON.stringify({version:1,assets:[{assetId:randomUUID(),name:'../public.png'}]}),JSON.stringify({version:1,assets:[],path:h.source})]){
    fs.writeFileSync(index,text);assert.throws(()=>new TaskMediaStore({directory:h.directory}),/损坏|无效/);assert.equal(fs.readFileSync(index,'utf8'),text);
  }
});

test('50项是现有本地上限；只读模式不改写或清理媒体',async t=>{
  const h=harness(t),legacy=Array.from({length:MAX_ITEMS},(_,index)=>({id:String(index),name:'old'})),draft=h.store.beginDraft({accountId:'public-account',mediaList:legacy});
  await assert.rejects(h.store.importFile(draft.draftId,h.source),/50项.*本地/);assert.throws(()=>h.store.beginDraft({accountId:'public-account',mediaList:[...legacy,{}]}),/50项.*本地/);
  const read=new TaskMediaStore({directory:h.directory,readOnly:true}),empty=read.beginDraft({accountId:'public-account'});await assert.rejects(read.importFile(empty.draftId,h.source),/只读/);assert.throws(()=>read.collect({jobs:[]}),/只读/);assert.deepEqual(fs.readdirSync(path.join(h.directory,'assets')),[]);
});

test('拒绝真实资产目录junction，替换后的目录与文件均不能被读写或清理',async t=>{
  const h=harness(t),outside=path.join(h.root,'public-outside');fs.mkdirSync(outside);const junction=path.join(h.root,'junction');fs.symlinkSync(outside,junction,process.platform==='win32'?'junction':'dir');
  assert.throws(()=>new TaskMediaStore({directory:junction}),/链接|junction/);
  const draft=h.draft();await h.store.importFile(draft.draftId,h.source);const ref=h.store.references(draft.draftId)[0],asset=h.store.assetPath(ref.assetId),original=path.join(h.root,'original-assets');fs.renameSync(path.join(h.directory,'assets'),original);fs.symlinkSync(outside,path.join(h.directory,'assets'),process.platform==='win32'?'junction':'dir');
  assert.throws(()=>h.store.assetPath(ref.assetId),/链接|junction/);assert.throws(()=>h.store.collect({jobs:[]}),/链接|junction/);await assert.rejects(h.store.importFile(draft.draftId,h.source),/链接|junction/);assert.deepEqual(fs.readdirSync(outside),[]);assert.deepEqual(fs.readFileSync(path.join(original,path.basename(asset))),png);
});

test('清理不跟随真实资产文件hardlink；仅清严格命名的孤立临时文件',async t=>{
  const h=harness(t),draft=h.draft();await h.store.importFile(draft.draftId,h.source);const ref=h.store.references(draft.draftId)[0],asset=h.store.assetPath(ref.assetId);h.store.close(draft.draftId);
  fs.unlinkSync(asset);fs.linkSync(h.source,asset);const report=h.store.collect({jobs:[]});assert.equal(report.removed.length,0);assert.equal(report.errors.length,1);assert.deepEqual(fs.readFileSync(h.source),png);
  fs.unlinkSync(asset);const temp=path.join(h.directory,'tmp',`copy-${randomUUID()}.part`),unknown=path.join(h.directory,'tmp','public-user-file.part');fs.writeFileSync(temp,'public own unfinished copy');fs.writeFileSync(unknown,'public unknown');
  const cleaned=h.store.collect({jobs:[]});assert.equal(cleaned.temporaryRemoved,1);assert.deepEqual(cleaned.removed,[ref.assetId]);assert.equal(fs.readFileSync(unknown,'utf8'),'public unknown');
});
