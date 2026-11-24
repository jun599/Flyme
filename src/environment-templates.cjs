'use strict';
// A local cold-start transaction, not the original crash + delayed xcopy.
// The caller must hold its single-instance lock and create no account Session
// until runPending finishes. Browser credentials remain machine/user-bound.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {renameFileSync}=require('./atomic-file.cjs');
const {PROFILE_MARKER}=require('./profile-continuity.cjs');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACCOUNT=/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const PLATFORM=/^[a-z][a-z0-9-]{0,63}$/;
const fail=code=>Object.assign(new Error('本机环境操作未完成：'+code),{code});
const clone=value=>structuredClone(value);
function noLinks(target,{missing=false}={}){
  const absolute=path.resolve(target),root=path.parse(absolute).root;let current=root;
  for(const part of absolute.slice(root.length).split(path.sep).filter(Boolean)){
    current=path.join(current,part);let stat;
    try{stat=fs.lstatSync(current);}catch(error){if(error.code==='ENOENT'){if(missing)return;throw fail('source-missing');}throw error;}
    if(stat.isSymbolicLink()||!stat.isFile()&&!stat.isDirectory())throw fail('unsafe-path');
  }
}
function fixed(root,...parts){const result=path.resolve(root,...parts);if(result!==root&&!result.startsWith(root+path.sep))throw fail('outside-data-root');noLinks(result,{missing:true});return result;}
function hashFile(file){const descriptor=fs.openSync(file,'r'),hash=crypto.createHash('sha256'),buffer=Buffer.allocUnsafe(1024*1024);try{let size;while((size=fs.readSync(descriptor,buffer,0,buffer.length,null))>0)hash.update(buffer.subarray(0,size));return hash.digest('hex');}finally{fs.closeSync(descriptor);}}
function versionsOf(input){const result={electron:input?.electron,chrome:input?.chrome,platform:process.platform,arch:process.arch};for(const key of ['electron','chrome'])if(typeof result[key]!=='string'||!/^[0-9a-z.-]{1,80}$/i.test(result[key]))throw fail('versions-unconfirmed');return result;}
const versionsMatch=(a,b)=>['electron','chrome','platform','arch'].every(key=>a?.[key]===b?.[key]);
function readJSON(file,fallback){if(!fs.existsSync(file))return clone(fallback);noLinks(file);if(fs.statSync(file).size>32*1024*1024)throw fail('metadata-too-large');try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{throw fail('metadata-corrupt');}}
function atomicJSON(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});noLinks(path.dirname(file));const temporary=file+'.tmp-'+crypto.randomUUID();let descriptor;try{descriptor=fs.openSync(temporary,'wx');fs.writeFileSync(descriptor,JSON.stringify(value,null,2));fs.fsyncSync(descriptor);fs.closeSync(descriptor);descriptor=undefined;renameFileSync(temporary,file);}finally{if(descriptor!==undefined)fs.closeSync(descriptor);if(fs.existsSync(temporary))fs.unlinkSync(temporary);}}

class EnvironmentTemplates{
  constructor({dataDir,testFaultHook,prepareAppliedProfile,maxFiles=100000,maxBytes=4*1024*1024*1024}={}){
    if(typeof dataDir!=='string'||!path.isAbsolute(dataDir))throw fail('data-directory-required');noLinks(dataDir,{missing:true});fs.mkdirSync(dataDir,{recursive:true});noLinks(dataDir);
    this.dataDir=fs.realpathSync(dataDir);this.root=fixed(this.dataDir,'environment-templates');this.partitions=fixed(this.dataDir,'browser','Partitions');this.fault=testFaultHook;this.maxFiles=maxFiles;this.maxBytes=maxBytes;
    this.prepareAppliedProfile=prepareAppliedProfile;
    this.catalogFile=fixed(this.root,'catalog.json');this.pendingFile=fixed(this.root,'pending.json');this.journalFile=fixed(this.root,'journal.json');this.resultFile=fixed(this.root,'last-result.json');
  }
  point(name){if(this.fault?.(name)==='interrupt')throw Object.assign(fail('interrupted'),{interrupted:true});}
  uuid(value){if(typeof value!=='string'||!UUID.test(value))throw fail('invalid-template-id');return value;}
  account(id,accounts){if(typeof id!=='string'||!ACCOUNT.test(id)||!Array.isArray(accounts))throw fail('invalid-account');const account=accounts.find(account=>account?.id===id);if(!account||typeof account.platform!=='string'||!PLATFORM.test(account.platform))throw fail('account-not-found');return account;}
  partition(id){if(typeof id!=='string'||!ACCOUNT.test(id))throw fail('invalid-account');return fixed(this.partitions,'free-rebuild-'+id);}
  snapshotDir(id){return fixed(this.root,'snapshots',this.uuid(id));}
  stageDir(id){return fixed(this.root,'staging',this.uuid(id));}
  backupDir(id){return fixed(this.root,'backups',this.uuid(id));}
  catalog(){const result=readJSON(this.catalogFile,{version:1,templates:[]});if(result?.version!==1||!Array.isArray(result.templates)||result.templates.length>10000)throw fail('catalog-corrupt');for(const item of result.templates){this.uuid(item?.id);if(typeof item.name!=='string'||!PLATFORM.test(item.platform||'')||!ACCOUNT.test(item.sourceAccountId||'')||!Number.isSafeInteger(item.files)||!Number.isSafeInteger(item.bytes))throw fail('catalog-corrupt');}return result;}
  list(){return clone(this.catalog().templates);}
  pending(){const pending=readJSON(this.pendingFile,null);if(!pending)return null;this.operation(pending);if(pending.kind==='remove')throw fail('operation-corrupt');return pending;}
  operation(value){if(!value||value.version!==1||!['save','apply','remove'].includes(value.kind))throw fail('operation-corrupt');this.uuid(value.id);this.uuid(value.templateId);if(!ACCOUNT.test(value.accountId||'')||!PLATFORM.test(value.platform||'')||!versionsMatch(value.versions,versionsOf(value.versions)))throw fail('operation-corrupt');return value;}
  requestSave({accountId,name},accounts,versions){
    const account=this.account(accountId,accounts);if(this.pending()||fs.existsSync(this.journalFile))throw fail('operation-already-pending');
    if(typeof name!=='string'||!name.trim()||name.length>100||/[\0-\x1f]/.test(name))throw fail('invalid-template-name');
    const source=this.partition(accountId);if(!fs.existsSync(source)||!fs.lstatSync(source).isDirectory())throw fail('source-missing');
    const operation={version:1,id:crypto.randomUUID(),kind:'save',templateId:crypto.randomUUID(),accountId,platform:account.platform,name:name.trim(),versions:versionsOf(versions),requestedAt:Date.now()};atomicJSON(this.pendingFile,operation);
    return {operationId:operation.id,kind:operation.kind,templateId:operation.templateId,restartRequired:true};
  }
  requestApply({templateId,accountId},accounts,versions){
    const account=this.account(accountId,accounts);if(this.pending()||fs.existsSync(this.journalFile))throw fail('operation-already-pending');
    const item=this.catalog().templates.find(item=>item.id===this.uuid(templateId));if(!item)throw fail('template-not-found');if(item.platform!==account.platform)throw fail('platform-mismatch');const normalized=versionsOf(versions);if(!versionsMatch(item.versions,normalized))throw fail('version-mismatch');
    const operation={version:1,id:crypto.randomUUID(),kind:'apply',templateId,accountId,platform:account.platform,versions:normalized,requestedAt:Date.now()};atomicJSON(this.pendingFile,operation);
    return {operationId:operation.id,kind:operation.kind,templateId,restartRequired:true};
  }
  tree(directory){
    noLinks(directory);if(!fs.lstatSync(directory).isDirectory())throw fail('not-a-directory');const files=[],directories=[];let bytes=0;
    const walk=(current,relative='')=>{
      for(const entry of fs.readdirSync(current,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)){
        const absolute=path.join(current,entry.name),name=relative?relative+'/'+entry.name:entry.name;
        noLinks(absolute);const stat=fs.lstatSync(absolute);
        if(stat.isDirectory()){
          if(name===PROFILE_MARKER)throw fail('invalid-profile-marker');
          if(directories.length>=this.maxFiles)throw fail('snapshot-limit');directories.push(name);walk(absolute,name);
        }else if(stat.isFile()){
          if(stat.nlink>1)throw fail('unsafe-hardlink');
          // The host binds this marker to the target account; it is not browser environment data.
          if(name===PROFILE_MARKER)continue;
          bytes+=stat.size;if(files.length>=this.maxFiles||bytes>this.maxBytes)throw fail('snapshot-limit');
          files.push({path:name,size:stat.size,sha256:hashFile(absolute)});
        }else throw fail('unsafe-path');
      }
    };
    walk(directory);return {files,directories,bytes};
  }
  manifest(id){
    const directory=this.snapshotDir(id),manifest=readJSON(fixed(directory,'manifest.json'),null);
    if(manifest?.version!==1||manifest.templateId!==id||!UUID.test(manifest.operationId||'')||!ACCOUNT.test(manifest.sourceAccountId||'')||!PLATFORM.test(manifest.platform||'')||!Array.isArray(manifest.files)||manifest.files.length>this.maxFiles||!Array.isArray(manifest.directories)||manifest.directories.length>this.maxFiles)throw fail('manifest-corrupt');
    const paths=new Set();let bytes=0;
    for(const name of manifest.directories){if(typeof name!=='string'||!name||path.isAbsolute(name)||name.split('/').some(part=>!part||part==='.'||part==='..'||part.includes('\\')||part.includes(':'))||paths.has(name))throw fail('manifest-corrupt');paths.add(name);}
    for(const item of manifest.files){if(typeof item?.path!=='string'||!item.path||path.isAbsolute(item.path)||item.path.split('/').some(part=>!part||part==='.'||part==='..'||part.includes('\\')||part.includes(':'))||paths.has(item.path)||!Number.isSafeInteger(item.size)||item.size<0||!/^([a-f0-9]{64})$/.test(item.sha256||''))throw fail('manifest-corrupt');paths.add(item.path);bytes+=item.size;}
    if(bytes>this.maxBytes||manifest.bytes!==bytes)throw fail('manifest-corrupt');return manifest;
  }
  verify(directory,manifest){const actual=this.tree(directory);if(JSON.stringify(actual.files)!==JSON.stringify(manifest.files)||JSON.stringify(actual.directories)!==JSON.stringify(manifest.directories)||actual.bytes!==manifest.bytes)throw fail('snapshot-integrity-failed');return actual;}
  copy(source,destination){
    const before=this.tree(source);if(fs.existsSync(destination))throw fail('stage-already-exists');fs.mkdirSync(destination,{recursive:true});noLinks(destination);
    // Cold source only. Keep WAL/journal files intact; never selectively discard
    // unknown browser files or infer database consistency from a live copy.
    const makeDirectories=(current,relative='')=>{for(const entry of fs.readdirSync(current,{withFileTypes:true})){const item=path.join(current,entry.name),next=relative?path.join(relative,entry.name):entry.name;noLinks(item);if(entry.isDirectory()){fs.mkdirSync(fixed(destination,next));makeDirectories(item,next);}}};makeDirectories(source);
    for(const item of before.files){const target=fixed(destination,...item.path.split('/'));fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(fixed(source,...item.path.split('/')),target,fs.constants.COPYFILE_EXCL);const descriptor=fs.openSync(target,'r+');try{fs.fsyncSync(descriptor);}finally{fs.closeSync(descriptor);}}
    const after=this.tree(source);if(JSON.stringify(before)!==JSON.stringify(after))throw fail('source-changed-during-copy');this.verify(destination,{...before});return before;
  }
  cleanupStage(id){const directory=this.stageDir(id);if(!fs.existsSync(directory))return;this.tree(directory);fs.rmSync(directory,{recursive:true});}
  journal(operation,phase,extra={}){atomicJSON(this.journalFile,{version:1,operation,phase,...extra});this.point('journal-'+phase);}
  complete(operation,extra={}){
    const result={operationId:operation.id,kind:operation.kind,templateId:operation.templateId,accountId:operation.accountId,status:'complete',loginRestorationVerified:false,...extra};atomicJSON(this.resultFile,result);
    if(fs.existsSync(this.pendingFile)){const pending=this.pending();if(pending?.id!==operation.id)throw fail('pending-operation-changed');fs.unlinkSync(this.pendingFile);}
    if(fs.existsSync(this.journalFile))fs.unlinkSync(this.journalFile);return result;
  }
  commitSave(operation,manifest){
    const catalog=this.catalog();const item={id:operation.templateId,name:operation.name,sourceAccountId:operation.accountId,platform:operation.platform,versions:clone(operation.versions),createdAt:manifest.createdAt,files:manifest.files.length,bytes:manifest.bytes};
    const index=catalog.templates.findIndex(item=>item.id===operation.templateId);if(index<0)catalog.templates.push(item);else catalog.templates[index]=item;
    atomicJSON(this.catalogFile,catalog);return this.complete(operation,{files:item.files,bytes:item.bytes});
  }
  save(operation){
    const source=this.partition(operation.accountId),stage=this.stageDir(operation.id),final=this.snapshotDir(operation.templateId);this.journal(operation,'copying');fs.mkdirSync(stage,{recursive:true});
    const contents=this.copy(source,fixed(stage,'snapshot')),manifest={version:1,templateId:operation.templateId,operationId:operation.id,sourceAccountId:operation.accountId,platform:operation.platform,versions:clone(operation.versions),createdAt:Date.now(),...contents};atomicJSON(fixed(stage,'manifest.json'),manifest);this.point('after-stage');this.journal(operation,'staged');
    if(fs.existsSync(final))throw fail('template-already-exists');fs.mkdirSync(path.dirname(final),{recursive:true});fs.renameSync(stage,final);this.point('after-install');this.journal(operation,'installed');return this.commitSave(operation,manifest);
  }
  apply(operation){
    const manifest=this.manifest(operation.templateId);if(manifest.platform!==operation.platform)throw fail('platform-mismatch');if(!versionsMatch(manifest.versions,operation.versions))throw fail('version-mismatch');
    const source=fixed(this.snapshotDir(operation.templateId),'snapshot');this.verify(source,manifest);
    const stage=this.stageDir(operation.id),payload=fixed(stage,'payload'),target=this.partition(operation.accountId),backup=this.backupDir(operation.id),hadTarget=fs.existsSync(target);this.journal(operation,'copying',{hadTarget});fs.mkdirSync(stage,{recursive:true});this.copy(source,payload);this.verify(payload,manifest);this.point('after-stage');this.journal(operation,'staged',{hadTarget});
    this.prepareAppliedProfile?.(operation.accountId,payload);
    if(hadTarget){this.tree(target);fs.mkdirSync(path.dirname(backup),{recursive:true});if(fs.existsSync(backup))throw fail('backup-already-exists');this.journal(operation,'backing-up',{hadTarget});fs.renameSync(target,backup);this.point('after-backup');}
    this.journal(operation,'backed-up',{hadTarget});fs.mkdirSync(path.dirname(target),{recursive:true});fs.renameSync(payload,target);this.point('after-install');this.journal(operation,'installed',{hadTarget});this.verify(target,manifest);this.cleanupStage(operation.id);
    // Old target is retained as a local recovery backup, never called a portable
    // login archive and never removed by template deletion.
    return this.complete(operation,{files:manifest.files.length,bytes:manifest.bytes,backupRetained:hadTarget,backupId:hadTarget?operation.id:null});
  }
  rollback(journal){
    const operation=this.operation(journal.operation),stage=this.stageDir(operation.id),target=this.partition(operation.accountId),backup=this.backupDir(operation.id);
    if(operation.kind==='save'&&fs.existsSync(this.snapshotDir(operation.templateId))){
      const manifest=this.manifest(operation.templateId);if(manifest.operationId!==operation.id)throw fail('recovery-template-conflict');this.verify(fixed(this.snapshotDir(operation.templateId),'snapshot'),manifest);
      // Withdraw the index before deleting its verified snapshot. If this save
      // fails, both remain intact with the journal for cold-start recovery.
      const catalog=this.catalog();if(catalog.templates.some(item=>item.id===operation.templateId)){catalog.templates=catalog.templates.filter(item=>item.id!==operation.templateId);atomicJSON(this.catalogFile,catalog);}
      fs.mkdirSync(stage,{recursive:true});fs.renameSync(this.snapshotDir(operation.templateId),fixed(stage,'aborted-template'));
    }
    if(operation.kind==='apply'&&fs.existsSync(backup)){
      this.tree(backup);
      if(fs.existsSync(target)){this.tree(target);const quarantine=fixed(stage,'interrupted-target');fs.mkdirSync(stage,{recursive:true});if(fs.existsSync(quarantine))throw fail('recovery-target-conflict');fs.renameSync(target,quarantine);}
      fs.mkdirSync(path.dirname(target),{recursive:true});fs.renameSync(backup,target);
    }else if(operation.kind==='apply'&&journal.hadTarget===false&&['backed-up','installed'].includes(journal.phase)&&fs.existsSync(target)){
      this.tree(target);const quarantine=fixed(stage,'interrupted-target');fs.mkdirSync(stage,{recursive:true});if(fs.existsSync(quarantine))throw fail('recovery-target-conflict');fs.renameSync(target,quarantine);
    }
    this.cleanupStage(operation.id);
  }
  recover(journal,accounts,versions){
    if(journal?.version!==1||!['copying','staged','backing-up','backed-up','installed','removing','catalog-removed'].includes(journal.phase))throw fail('journal-corrupt');const operation=this.operation(journal.operation);
    if(operation.kind==='remove')return this.finishRemove(operation,true,journal.phase==='catalog-removed');
    this.account(operation.accountId,accounts);
    if(this.account(operation.accountId,accounts).platform!==operation.platform||!versionsMatch(operation.versions,versions)){
      this.rollback(journal);const result={operationId:operation.id,kind:operation.kind,status:'failed',code:'recovery-binding-mismatch',recovered:true,loginRestorationVerified:false};atomicJSON(this.resultFile,result);if(fs.existsSync(this.pendingFile))fs.unlinkSync(this.pendingFile);fs.unlinkSync(this.journalFile);return result;
    }
    if(operation.kind==='save'&&fs.existsSync(this.snapshotDir(operation.templateId))){const manifest=this.manifest(operation.templateId);if(manifest.operationId!==operation.id)throw fail('recovery-template-conflict');this.verify(fixed(this.snapshotDir(operation.templateId),'snapshot'),manifest);return {...this.commitSave(operation,manifest),recovered:true};}
    if(operation.kind==='apply'&&['backing-up','backed-up','installed'].includes(journal.phase)){
      const target=this.partition(operation.accountId),manifest=this.manifest(operation.templateId);
      if(fs.existsSync(target))try{this.verify(target,manifest);this.cleanupStage(operation.id);return this.complete(operation,{recovered:true,backupRetained:fs.existsSync(this.backupDir(operation.id)),backupId:fs.existsSync(this.backupDir(operation.id))?operation.id:null});}catch(error){if(error.code!=='snapshot-integrity-failed')throw error;}
    }
    this.rollback(journal);const result={operationId:operation.id,kind:operation.kind,templateId:operation.templateId,accountId:operation.accountId,status:'failed',code:'interrupted-rolled-back',recovered:true,loginRestorationVerified:false};atomicJSON(this.resultFile,result);if(fs.existsSync(this.pendingFile))fs.unlinkSync(this.pendingFile);fs.unlinkSync(this.journalFile);return result;
  }
  runPending({accounts,versions,coldBoundary=false}={}){
    if(coldBoundary!==true)throw fail('cold-boundary-required');const current=versionsOf(versions),results=[];
    const journal=readJSON(this.journalFile,null);if(journal){results.push(this.recover(journal,accounts,current));return {processed:results.length,results,loginRestorationVerified:false};}
    const operation=this.pending();if(!operation)return {processed:0,results,loginRestorationVerified:false};
    try{
      const account=this.account(operation.accountId,accounts);if(account.platform!==operation.platform)throw fail('platform-mismatch');if(!versionsMatch(operation.versions,current))throw fail('version-mismatch');
      const result=operation.kind==='save'?this.save(operation):this.apply(operation);results.push(result);
    }catch(error){
      if(error.interrupted)throw error;
      const active=readJSON(this.journalFile,null);if(active)this.rollback(active);
      if(fs.existsSync(this.journalFile))fs.unlinkSync(this.journalFile);if(fs.existsSync(this.pendingFile))fs.unlinkSync(this.pendingFile);
      const result={operationId:operation.id,kind:operation.kind,templateId:operation.templateId,accountId:operation.accountId,status:'failed',code:/^[a-z0-9-]{1,80}$/.test(error.code||'')?error.code:'filesystem-operation-failed',loginRestorationVerified:false};atomicJSON(this.resultFile,result);results.push(result);
    }
    return {processed:results.length,results,loginRestorationVerified:false};
  }
  remove({templateId}){
    this.uuid(templateId);if(this.pending()||fs.existsSync(this.journalFile))throw fail('operation-pending');const catalog=this.catalog(),index=catalog.templates.findIndex(item=>item.id===templateId);if(index<0)throw fail('template-not-found');
    const item=catalog.templates[index],operation={version:1,id:crypto.randomUUID(),kind:'remove',templateId,accountId:item.sourceAccountId,platform:item.platform,versions:item.versions,requestedAt:Date.now()};this.journal(operation,'removing');return this.finishRemove(operation,false);
  }
  finishRemove(operation,recovered,catalogRemoved=false){
    const directory=this.snapshotDir(operation.templateId),quarantine=this.stageDir(operation.id);let moved=false;
    const catalog=this.catalog();if(catalogRemoved&&catalog.templates.some(item=>item.id===operation.templateId))throw fail('recovery-template-conflict');
    try{
      // Older versions moved a partly deleted directory back after committing
      // removal. Its manifest may be gone; the journal and absent catalog entry
      // now own cleanup, while tree() still rejects links and unsafe contents.
      if(fs.existsSync(directory)){if(fs.existsSync(quarantine))throw fail('recovery-template-conflict');if(!catalogRemoved)this.manifest(operation.templateId);this.tree(directory);fs.mkdirSync(path.dirname(quarantine),{recursive:true});fs.renameSync(directory,quarantine);moved=true;this.point('remove-after-rename');}
      if(!catalogRemoved){catalog.templates=catalog.templates.filter(item=>item.id!==operation.templateId);atomicJSON(this.catalogFile,catalog);this.journal(operation,'catalog-removed');catalogRemoved=true;}
      this.cleanupStage(operation.id);return this.complete(operation,{removed:true,recovered,partitionsTouched:false});
    }catch(error){if(error.interrupted)throw error;if(!catalogRemoved&&moved&&fs.existsSync(quarantine)&&!fs.existsSync(directory))fs.renameSync(quarantine,directory);throw error;}
  }
}
module.exports={EnvironmentTemplates};
