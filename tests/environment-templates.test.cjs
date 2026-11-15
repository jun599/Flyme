'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {EnvironmentTemplates}=require('../src/environment-templates.cjs');
const versions={electron:'44.4.3',chrome:'152.0.0.0'},accounts=[{id:'a',platform:'whatsapp'},{id:'b',platform:'whatsapp'},{id:'t',platform:'telegram-k'}];
function fixture(t,options={}){
  const root=path.resolve(__dirname,'../output/tests');fs.mkdirSync(root,{recursive:true});const directory=fs.mkdtempSync(path.join(root,'environment-templates-'));t.after(()=>{assert.ok(directory.startsWith(root+path.sep));fs.rmSync(directory,{recursive:true,force:true});});
  const dataDir=path.join(directory,'profile'),partition=id=>path.join(dataDir,'browser','Partitions','free-rebuild-'+id);fs.mkdirSync(path.join(partition('a'),'Local Storage','leveldb'),{recursive:true});fs.mkdirSync(path.join(partition('a'),'Network'),{recursive:true});fs.mkdirSync(path.join(partition('a'),'empty'),{recursive:true});fs.writeFileSync(path.join(partition('a'),'Local Storage','leveldb','CURRENT'),'PUBLIC-MANIFEST');fs.writeFileSync(path.join(partition('a'),'Network','Cookies'),'PUBLIC-COOKIE-FIXTURE');fs.writeFileSync(path.join(partition('a'),'Network','Cookies-wal'),'PUBLIC-WAL-FIXTURE');fs.mkdirSync(partition('b'),{recursive:true});fs.writeFileSync(path.join(partition('b'),'old-only'),'PUBLIC-OLD-TARGET');fs.writeFileSync(path.join(dataDir,'state.json'),'NEVER_COPY_PROGRAM_KEY');fs.writeFileSync(path.join(dataDir,'contact-notes.json'),'NEVER_COPY_CONTACT_NOTES');
  const h={directory,dataDir,partition,manager:new EnvironmentTemplates({dataDir,...options})};h.run=()=>h.manager.runPending({accounts,versions,coldBoundary:true});h.save=()=>{const request=h.manager.requestSave({accountId:'a',name:'Public template'},accounts,versions);const result=h.run();assert.equal(result.results[0].status,'complete',JSON.stringify(result.results[0]));return request.templateId;};return h;
}
test('可信请求只保存意图，不复制或修改partition；未确认冷态时拒绝执行并保留意图',t=>{
  const h=fixture(t),before=h.manager.tree(h.partition('a'));const request=h.manager.requestSave({accountId:'a',name:'Public saved'},accounts,versions);assert.equal(request.restartRequired,true);assert.deepEqual(h.manager.list(),[]);assert.deepEqual(h.manager.tree(h.partition('a')),before);assert.equal(fs.existsSync(path.join(h.dataDir,'environment-templates','snapshots')),false);assert.throws(()=>h.manager.runPending({accounts,versions}),/cold-boundary-required/);assert.equal(h.manager.pending().id,request.operationId);assert.throws(()=>h.manager.requestSave({accountId:'a',name:'second'},accounts,versions),/already-pending/);
});
test('冷态保存包含空目录和原数据库日志，严格保存本机版本，不复制程序配置/密钥/备注',t=>{
  const h=fixture(t),id=h.save(),list=h.manager.list();assert.equal(list.length,1);assert.equal(list[0].id,id);assert.equal(list[0].platform,'whatsapp');assert.equal(list[0].files,3);assert.equal(list[0].versions.electron,versions.electron);const manifest=h.manager.manifest(id);assert.ok(manifest.directories.includes('empty'));assert.ok(manifest.files.some(item=>item.path==='Network/Cookies-wal'));assert.equal(manifest.files.some(item=>/state\.json|contact-notes/.test(item.path)),false);const snapshot=path.join(h.manager.snapshotDir(id),'snapshot');assert.deepEqual(h.manager.tree(snapshot),h.manager.tree(h.partition('a')));list[0].name='MUTATED';assert.equal(h.manager.list()[0].name,'Public template');assert.equal(h.manager.runPending({accounts,versions,coldBoundary:true}).processed,0);
});
test('使用模板先持久化意图，冷态原子替换而非合并，保留旧目标恢复备份且不影响源或应用数据',t=>{
  const h=fixture(t),id=h.save(),source=h.manager.tree(h.partition('a'));const request=h.manager.requestApply({templateId:id,accountId:'b'},accounts,versions);assert.equal(fs.readFileSync(path.join(h.partition('b'),'old-only'),'utf8'),'PUBLIC-OLD-TARGET');const result=h.run().results[0];assert.equal(result.status,'complete');assert.equal(result.backupRetained,true);assert.equal(result.backupId,request.operationId);assert.equal(result.loginRestorationVerified,false);assert.deepEqual(h.manager.tree(h.partition('b')),source);assert.deepEqual(h.manager.tree(h.partition('a')),source);assert.equal(fs.existsSync(path.join(h.partition('b'),'old-only')),false);assert.equal(fs.readFileSync(path.join(h.manager.backupDir(request.operationId),'old-only'),'utf8'),'PUBLIC-OLD-TARGET');assert.equal(fs.readFileSync(path.join(h.dataDir,'state.json'),'utf8'),'NEVER_COPY_PROGRAM_KEY');assert.equal(fs.readFileSync(path.join(h.dataDir,'contact-notes.json'),'utf8'),'NEVER_COPY_CONTACT_NOTES');
});
test('不同平台、版本、账号和路径不能排入操作；重启前版本变更也不触目标',t=>{
  const h=fixture(t),id=h.save(),before=h.manager.tree(h.partition('b'));for(const request of [{templateId:id,accountId:'t'},{templateId:'../outside',accountId:'b'},{templateId:id,accountId:'../b'}])assert.throws(()=>h.manager.requestApply(request,accounts,versions));assert.throws(()=>h.manager.requestApply({templateId:id,accountId:'b'},accounts,{...versions,electron:'99.0.0'}),/version-mismatch/);h.manager.requestApply({templateId:id,accountId:'b'},accounts,versions);const result=h.manager.runPending({accounts,versions:{...versions,chrome:'999'},coldBoundary:true});assert.equal(result.results[0].code,'version-mismatch');assert.deepEqual(h.manager.tree(h.partition('b')),before);assert.equal(h.manager.pending(),null);
});
test('完整性篡改、额外文件与恶意manifest路径均拒绝，目标与程序数据保持原件',t=>{
  const h=fixture(t),id=h.save(),before=h.manager.tree(h.partition('b')),snapshot=path.join(h.manager.snapshotDir(id),'snapshot'),file=path.join(snapshot,'Network','Cookies');fs.writeFileSync(file,'TAMPERED');h.manager.requestApply({templateId:id,accountId:'b'},accounts,versions);assert.equal(h.run().results[0].code,'snapshot-integrity-failed');assert.deepEqual(h.manager.tree(h.partition('b')),before);
  fs.writeFileSync(file,'PUBLIC-COOKIE-FIXTURE');fs.writeFileSync(path.join(snapshot,'extra'),'TAMPERED');h.manager.requestApply({templateId:id,accountId:'b'},accounts,versions);assert.equal(h.run().results[0].code,'snapshot-integrity-failed');fs.unlinkSync(path.join(snapshot,'extra'));
  const manifestPath=path.join(h.manager.snapshotDir(id),'manifest.json'),manifest=JSON.parse(fs.readFileSync(manifestPath));manifest.files[0].path='../../state.json';fs.writeFileSync(manifestPath,JSON.stringify(manifest));h.manager.requestApply({templateId:id,accountId:'b'},accounts,versions);assert.equal(h.run().results[0].code,'manifest-corrupt');assert.deepEqual(h.manager.tree(h.partition('b')),before);assert.equal(fs.readFileSync(path.join(h.dataDir,'state.json'),'utf8'),'NEVER_COPY_PROGRAM_KEY');
});
test('source中的junction不跟随、不复制外部文件，真实源目标未变',t=>{
  const h=fixture(t),external=path.join(h.directory,'outside');fs.mkdirSync(external);fs.writeFileSync(path.join(external,'never-copy'),'PUBLIC-EXTERNAL');const link=path.join(h.partition('a'),'junction');fs.symlinkSync(external,link,process.platform==='win32'?'junction':'dir');h.manager.requestSave({accountId:'a',name:'Unsafe'},accounts,versions);const result=h.run();assert.equal(result.results[0].status,'failed');assert.equal(result.results[0].code,'unsafe-path');assert.deepEqual(h.manager.list(),[]);assert.equal(fs.readFileSync(path.join(external,'never-copy'),'utf8'),'PUBLIC-EXTERNAL');fs.unlinkSync(link);
});
test('根路径junction与源hardlink均拒绝，不借由自有路径复制外部文件',t=>{
  const h=fixture(t),outside=path.join(h.directory,'outside-root');fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,'public-file'),'PUBLIC-HARDLINK');const rootLink=path.join(h.directory,'root-link');fs.symlinkSync(outside,rootLink,process.platform==='win32'?'junction':'dir');assert.throws(()=>new EnvironmentTemplates({dataDir:rootLink}),/unsafe-path/);fs.unlinkSync(rootLink);
  const link=path.join(h.partition('a'),'hardlink');fs.linkSync(path.join(outside,'public-file'),link);h.manager.requestSave({accountId:'a',name:'Hardlink'},accounts,versions);assert.equal(h.run().results[0].code,'unsafe-hardlink');assert.deepEqual(h.manager.list(),[]);fs.unlinkSync(link);assert.equal(fs.readFileSync(path.join(outside,'public-file'),'utf8'),'PUBLIC-HARDLINK');
});
test('stage失败与复制资源上限不会产生可用模板或修改目标',t=>{
  const h=fixture(t,{testFaultHook:point=>{if(point==='after-stage')throw Error('public copy failure');}}),before=h.manager.tree(h.partition('a'));h.manager.requestSave({accountId:'a',name:'Failure'},accounts,versions);assert.equal(h.run().results[0].status,'failed');assert.deepEqual(h.manager.list(),[]);assert.deepEqual(h.manager.tree(h.partition('a')),before);
  const limited=new EnvironmentTemplates({dataDir:h.dataDir,maxBytes:1});limited.requestSave({accountId:'a',name:'Too big'},accounts,versions);assert.equal(limited.runPending({accounts,versions,coldBoundary:true}).results[0].code,'snapshot-limit');assert.deepEqual(limited.list(),[]);
});
test('apply在旧目录备份后失败，恢复原目标且不删除其他账号',t=>{
  const h=fixture(t),id=h.save(),before=h.manager.tree(h.partition('b')),source=h.manager.tree(h.partition('a'));h.manager=new EnvironmentTemplates({dataDir:h.dataDir,testFaultHook:point=>{if(point==='after-backup')throw Error('public install failure');}});h.manager.requestApply({templateId:id,accountId:'b'},accounts,versions);assert.equal(h.run().results[0].status,'failed');assert.deepEqual(h.manager.tree(h.partition('b')),before);assert.deepEqual(h.manager.tree(h.partition('a')),source);assert.equal(fs.existsSync(h.manager.journalFile),false);
});
test('保存rename后进程中断，下一次冷启动验证并提交catalog，不重复复制或丢失原源',t=>{
  const h=fixture(t,{testFaultHook:point=>point==='after-install'?'interrupt':undefined}),before=h.manager.tree(h.partition('a')),request=h.manager.requestSave({accountId:'a',name:'Interrupted save'},accounts,versions);assert.throws(()=>h.run(),/interrupted/);assert.equal(fs.existsSync(h.manager.journalFile),true);const recovered=new EnvironmentTemplates({dataDir:h.dataDir});const result=recovered.runPending({accounts,versions,coldBoundary:true});assert.equal(result.results[0].status,'complete');assert.equal(result.results[0].recovered,true);assert.equal(recovered.list()[0].id,request.templateId);assert.deepEqual(recovered.tree(h.partition('a')),before);assert.equal(recovered.pending(),null);
});
test('apply备份后中断恢复原目标；安装后中断验证新目标并完成，旧备份仍保留',t=>{
  for(const point of ['after-backup','after-install']){
    const h=fixture(t),id=h.save(),old=h.manager.tree(h.partition('b')),source=h.manager.tree(h.partition('a'));h.manager=new EnvironmentTemplates({dataDir:h.dataDir,testFaultHook:at=>at===point?'interrupt':undefined});const request=h.manager.requestApply({templateId:id,accountId:'b'},accounts,versions);assert.throws(()=>h.run(),/interrupted/);const recovered=new EnvironmentTemplates({dataDir:h.dataDir}),result=recovered.runPending({accounts,versions,coldBoundary:true}).results[0];assert.equal(result.recovered,true);
    if(point==='after-backup'){assert.equal(result.status,'failed');assert.deepEqual(recovered.tree(h.partition('b')),old);}else{assert.equal(result.status,'complete');assert.deepEqual(recovered.tree(h.partition('b')),source);assert.equal(result.backupRetained,true);assert.equal(fs.existsSync(recovered.backupDir(request.operationId)),true);}assert.equal(recovered.pending(),null);assert.equal(fs.existsSync(recovered.journalFile),false);
  }
});
test('恢复时版本变化不把旧模板安装判成功，已有目标备份安全回滚',t=>{
  const h=fixture(t),id=h.save(),before=h.manager.tree(h.partition('b'));h.manager=new EnvironmentTemplates({dataDir:h.dataDir,testFaultHook:at=>at==='after-install'?'interrupt':undefined});h.manager.requestApply({templateId:id,accountId:'b'},accounts,versions);assert.throws(()=>h.run(),/interrupted/);const recovered=new EnvironmentTemplates({dataDir:h.dataDir}),result=recovered.runPending({accounts,versions:{...versions,electron:'99'},coldBoundary:true}).results[0];assert.equal(result.status,'failed');assert.equal(result.code,'recovery-binding-mismatch');assert.deepEqual(recovered.tree(h.partition('b')),before);
});
test('删除模板仅改指定模板和catalog，不改partition/备份；删除中断下一次冷启动可完成',t=>{
  const h=fixture(t),id=h.save(),source=h.manager.tree(h.partition('a'));h.manager.requestApply({templateId:id,accountId:'b'},accounts,versions);const applied=h.run().results[0],target=h.manager.tree(h.partition('b')),backup=h.manager.tree(h.manager.backupDir(applied.backupId));h.manager=new EnvironmentTemplates({dataDir:h.dataDir,testFaultHook:point=>point==='remove-after-rename'?'interrupt':undefined});assert.throws(()=>h.manager.remove({templateId:id}),/interrupted/);const recovered=new EnvironmentTemplates({dataDir:h.dataDir}),result=recovered.runPending({accounts,versions,coldBoundary:true}).results[0];assert.equal(result.removed,true);assert.equal(result.partitionsTouched,false);assert.deepEqual(recovered.list(),[]);assert.deepEqual(recovered.tree(h.partition('a')),source);assert.deepEqual(recovered.tree(h.partition('b')),target);assert.deepEqual(recovered.tree(h.manager.backupDir(applied.backupId)),backup);assert.throws(()=>recovered.remove({templateId:'../../outside'}),/invalid-template-id/);
});
test('正常删除不需要源账号仍在配置中，删除后没有目录或catalog残留，其他数据不动',t=>{
  const h=fixture(t),id=h.save(),source=h.manager.tree(h.partition('a')),target=h.manager.tree(h.partition('b'));const result=h.manager.remove({templateId:id});assert.equal(result.status,'complete');assert.equal(result.removed,true);assert.equal(result.partitionsTouched,false);assert.deepEqual(h.manager.list(),[]);assert.equal(fs.existsSync(h.manager.snapshotDir(id)),false);assert.equal(fs.existsSync(h.manager.journalFile),false);assert.deepEqual(h.manager.tree(h.partition('a')),source);assert.deepEqual(h.manager.tree(h.partition('b')),target);
});

test('删除部分成功后不恢复残缺模板，连续恢复失败后仍可完成且不动账号和备份',t=>{
  const h=fixture(t),id=h.save(),source=h.manager.tree(h.partition('a'));
  h.manager.requestApply({templateId:id,accountId:'b'},accounts,versions);const applied=h.run().results[0],target=h.manager.tree(h.partition('b')),backup=h.manager.tree(h.manager.backupDir(applied.backupId));
  const remove=fs.rmSync;let failures=0;
  const mocked=t.mock.method(fs,'rmSync',function(directory,...args){
    if(failures<2&&path.dirname(path.resolve(directory))===path.join(h.manager.root,'staging')){
      failures++;const manifest=path.join(directory,'manifest.json');if(fs.existsSync(manifest))fs.unlinkSync(manifest);
      throw Object.assign(Error('public partial removal EBUSY'),{code:'EBUSY'});
    }
    return Reflect.apply(remove,this,[directory,...args]);
  });
  assert.throws(()=>h.manager.remove({templateId:id}),/partial removal/);
  const journal=JSON.parse(fs.readFileSync(h.manager.journalFile));assert.equal(journal.phase,'catalog-removed');
  assert.equal(fs.existsSync(h.manager.snapshotDir(id)),false);assert.equal(fs.existsSync(h.manager.stageDir(journal.operation.id)),true);assert.deepEqual(h.manager.list(),[]);
  const firstRestart=new EnvironmentTemplates({dataDir:h.dataDir});assert.throws(()=>firstRestart.runPending({accounts,versions,coldBoundary:true}),/partial removal/);assert.equal(failures,2);
  mocked.mock.restore();
  const recovered=new EnvironmentTemplates({dataDir:h.dataDir}),result=recovered.runPending({accounts,versions,coldBoundary:true}).results[0];
  assert.equal(result.removed,true);assert.equal(result.recovered,true);assert.equal(result.partitionsTouched,false);assert.equal(fs.existsSync(recovered.journalFile),false);assert.equal(fs.existsSync(recovered.stageDir(journal.operation.id)),false);
  assert.equal(new EnvironmentTemplates({dataDir:h.dataDir}).runPending({accounts,versions,coldBoundary:true}).processed,0);
  assert.deepEqual(recovered.tree(h.partition('a')),source);assert.deepEqual(recovered.tree(h.partition('b')),target);assert.deepEqual(recovered.tree(recovered.backupDir(applied.backupId)),backup);
  assert.equal(fs.readFileSync(path.join(h.dataDir,'state.json'),'utf8'),'NEVER_COPY_PROGRAM_KEY');
});

test('旧版已搬回snapshot且清单丢失的catalog-removed残留可在冷启动继续清理',t=>{
  const h=fixture(t),id=h.save(),source=h.manager.tree(h.partition('a')),target=h.manager.tree(h.partition('b'));
  h.manager=new EnvironmentTemplates({dataDir:h.dataDir,testFaultHook:point=>point==='journal-catalog-removed'?'interrupt':undefined});
  assert.throws(()=>h.manager.remove({templateId:id}),/interrupted/);
  const journal=JSON.parse(fs.readFileSync(h.manager.journalFile)),stage=h.manager.stageDir(journal.operation.id);
  assert.equal(journal.version,1);assert.equal(journal.phase,'catalog-removed');fs.unlinkSync(path.join(stage,'manifest.json'));fs.renameSync(stage,h.manager.snapshotDir(id));
  const recovered=new EnvironmentTemplates({dataDir:h.dataDir}),result=recovered.runPending({accounts:[],versions,coldBoundary:true}).results[0];
  assert.equal(result.removed,true);assert.equal(result.partitionsTouched,false);assert.deepEqual(recovered.list(),[]);assert.equal(fs.existsSync(recovered.snapshotDir(id)),false);assert.equal(fs.existsSync(recovered.journalFile),false);
  assert.equal(recovered.runPending({accounts,versions,coldBoundary:true}).processed,0);assert.deepEqual(recovered.tree(h.partition('a')),source);assert.deepEqual(recovered.tree(h.partition('b')),target);
});

test('撤下catalog前失败仍恢复完整模板，旧删除journal不能越过重新出现的catalog引用',t=>{
  const h=fixture(t),id=h.save(),catalog=h.manager.catalog(),before=h.manager.tree(h.manager.snapshotDir(id)),open=fs.openSync;let failed=false;
  const mocked=t.mock.method(fs,'openSync',function(file,...args){if(!failed&&String(file).startsWith(h.manager.catalogFile+'.tmp-')){failed=true;throw Object.assign(Error('public catalog EIO'),{code:'EIO'});}return Reflect.apply(open,this,[file,...args]);});
  assert.throws(()=>h.manager.remove({templateId:id}),/catalog EIO/);mocked.mock.restore();assert.deepEqual(h.manager.catalog(),catalog);assert.deepEqual(h.manager.tree(h.manager.snapshotDir(id)),before);
  const journal=JSON.parse(fs.readFileSync(h.manager.journalFile));assert.equal(journal.phase,'removing');
  journal.phase='catalog-removed';fs.writeFileSync(h.manager.journalFile,JSON.stringify(journal));
  const recovered=new EnvironmentTemplates({dataDir:h.dataDir});assert.throws(()=>recovered.runPending({accounts,versions,coldBoundary:true}),/recovery-template-conflict/);assert.deepEqual(recovered.tree(recovered.snapshotDir(id)),before);
  journal.phase='removing';fs.writeFileSync(h.manager.journalFile,JSON.stringify(journal));assert.equal(recovered.runPending({accounts,versions,coldBoundary:true}).results[0].removed,true);
});

test('保存snapshot/catalog后结果写入失败，回滚索引和快照且保留原源，重启不出现失效模板',t=>{
  const h=fixture(t),before=h.manager.tree(h.partition('a'));h.manager.requestSave({accountId:'a',name:'Result write failure'},accounts,versions);
  const open=fs.openSync;let injected=false;t.mock.method(fs,'openSync',function(file,...args){if(!injected&&String(file).startsWith(h.manager.resultFile+'.tmp-')){injected=true;throw Object.assign(Error('public one-shot result EIO'),{code:'EIO'});}return Reflect.apply(open,this,[file,...args]);});
  assert.equal(h.run().results[0].status,'failed');assert.equal(injected,true);assert.deepEqual(h.manager.list(),[]);assert.deepEqual(h.manager.tree(h.partition('a')),before);
  const restarted=new EnvironmentTemplates({dataDir:h.dataDir});assert.deepEqual(restarted.list(),[]);assert.equal(restarted.runPending({accounts,versions,coldBoundary:true}).processed,0);assert.equal(fs.existsSync(restarted.journalFile),false);
});
test('保存失败后清理又失败时保留journal，重启完成一致回滚且不会留下失效catalog',t=>{
  const h=fixture(t),before=h.manager.tree(h.partition('a'));h.manager.requestSave({accountId:'a',name:'Cleanup failure'},accounts,versions);
  const open=fs.openSync;let injected=false;t.mock.method(fs,'openSync',function(file,...args){if(!injected&&String(file).startsWith(h.manager.resultFile+'.tmp-')){injected=true;throw Object.assign(Error('public result EIO'),{code:'EIO'});}return Reflect.apply(open,this,[file,...args]);});
  t.mock.method(h.manager,'cleanupStage',()=>{throw Error('public cleanup failure');});assert.throws(()=>h.run(),/public cleanup failure/);assert.equal(fs.existsSync(h.manager.journalFile),true);
  const restarted=new EnvironmentTemplates({dataDir:h.dataDir}),result=restarted.runPending({accounts,versions,coldBoundary:true});assert.equal(result.results[0].status,'failed');assert.deepEqual(restarted.list(),[]);assert.equal(fs.existsSync(restarted.journalFile),false);assert.deepEqual(restarted.tree(h.partition('a')),before);
});
test('回滚catalog本身失败时不删已安装快照，旧版installed journal在重启安全完成',t=>{
  const h=fixture(t),before=h.manager.tree(h.partition('a')),request=h.manager.requestSave({accountId:'a',name:'Rollback catalog failure'},accounts,versions);
  const open=fs.openSync;let resultFailed=false,catalogFailed=false;t.mock.method(fs,'openSync',function(file,...args){const target=String(file);if(!resultFailed&&target.startsWith(h.manager.resultFile+'.tmp-')){resultFailed=true;throw Object.assign(Error('public result EIO'),{code:'EIO'});}if(resultFailed&&!catalogFailed&&target.startsWith(h.manager.catalogFile+'.tmp-')){catalogFailed=true;throw Object.assign(Error('public catalog EIO'),{code:'EIO'});}return Reflect.apply(open,this,[file,...args]);});
  assert.throws(()=>h.run(),/public catalog EIO/);assert.equal(catalogFailed,true);assert.equal(fs.existsSync(h.manager.snapshotDir(request.templateId)),true);assert.equal(h.manager.list().length,1);assert.equal(fs.existsSync(h.manager.journalFile),true);
  const journal=JSON.parse(fs.readFileSync(h.manager.journalFile));assert.equal(journal.version,1);assert.equal(journal.phase,'installed');
  const restarted=new EnvironmentTemplates({dataDir:h.dataDir}),result=restarted.runPending({accounts,versions,coldBoundary:true});assert.equal(result.results[0].status,'complete');assert.equal(result.results[0].recovered,true);assert.equal(restarted.list().length,1);restarted.verify(path.join(restarted.snapshotDir(request.templateId),'snapshot'),restarted.manifest(request.templateId));assert.deepEqual(restarted.tree(h.partition('a')),before);
});
