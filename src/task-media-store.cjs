'use strict';

// Main-process-only media ownership. A renderer must never supply import paths.
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {Transform}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const {renameFileSync}=require('./atomic-file.cjs');
const {SEND_TYPES}=require('./task-media-submit.cjs');
const MAX_FILE_BYTES=100*1024*1024,MAX_ITEMS=50,MAX_ASSETS=100000,MAX_INDEX_BYTES=32*1024*1024;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// Keep historical asset metadata readable even when its format cannot be sent.
const TYPES={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp','.bmp':'image/bmp','.avif':'image/avif','.tif':'image/tiff','.tiff':'image/tiff','.ico':'image/vnd.microsoft.icon','.heic':'image/heic','.heif':'image/heif','.svg':'image/svg+xml','.mp4':'video/mp4','.m4v':'video/mp4','.mov':'video/quicktime','.webm':'video/webm','.avi':'video/x-msvideo','.mkv':'video/x-matroska','.3gp':'video/3gpp','.3g2':'video/3gpp2'};
const PREVIEW_TYPES=new Set(['image/png','image/jpeg','image/gif','image/webp','image/bmp','image/avif','image/vnd.microsoft.icon','video/mp4','video/quicktime','video/webm']);
const clone=value=>structuredClone(value);
const abortError=()=>Object.assign(new Error('媒体导入已取消或草稿已失效'),{name:'AbortError',code:'ABORT_ERR'});
const record=value=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;
function identifier(value,label='媒体ID'){if(typeof value!=='string'||!UUID.test(value))throw new Error(`${label}无效`);return value;}
function filename(value){if(typeof value!=='string'||!value||value.length>255||/[\0-\x1f\x7f/\\<>:"|?*]/.test(value)||/[. ]$/.test(value)||/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(value))throw new Error('媒体文件名无效');return value;}
function metadata(value,{asset=false}={}) {
  if(!record(value))throw new Error('媒体元数据无效');
  const keys=asset?['assetId','name','type','size','sha256','extension','createdAt']:['id','assetId','name','type','size','sha256'];
  if(Reflect.ownKeys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key))||Reflect.ownKeys(value).some(key=>typeof key!=='string'||!keys.includes(key)||!Object.hasOwn(Object.getOwnPropertyDescriptor(value,key),'value')))throw new Error('媒体元数据字段无效');
  identifier(value.assetId);if(!asset)identifier(value.id,'媒体项ID');filename(value.name);
  const extension=path.extname(value.name).toLowerCase();
  if(!Object.hasOwn(TYPES,extension)||TYPES[extension]!==value.type||!Number.isSafeInteger(value.size)||value.size<1||value.size>MAX_FILE_BYTES||typeof value.sha256!=='string'||!/^[0-9a-f]{64}$/.test(value.sha256))throw new Error('媒体类型、大小或摘要无效');
  if(asset&&(value.extension!==extension||!Number.isSafeInteger(value.createdAt)||value.createdAt<0||value.createdAt>8640000000000000))throw new Error('媒体资产元数据无效');
  return value;
}
function checkType(head,type) {
  const ascii=head.toString('latin1'),ftyp=head.length>=16&&ascii.slice(4,8)==='ftyp';
  const matches={
    'image/png':head.length>=24&&head.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&ascii.slice(12,16)==='IHDR',
    'image/jpeg':head.length>=3&&head[0]===255&&head[1]===216&&head[2]===255,
    'image/gif':/^GIF8[79]a/.test(ascii),
    'image/webp':ascii.startsWith('RIFF')&&ascii.slice(8,12)==='WEBP',
    'video/mp4':ftyp&&/isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV/.test(ascii.slice(8)),
    'video/quicktime':ftyp&&ascii.slice(8,12)==='qt  ',
    'video/webm':head.length>=4&&head.subarray(0,4).equals(Buffer.from([26,69,223,163]))&&ascii.includes('webm')
  };
  if(!matches[type])throw new Error('媒体内容与文件类型不符或格式不受支持');
}
function statOrNull(file,options){try{return fs.lstatSync(file,options);}catch(error){if(error.code==='ENOENT')return null;throw error;}}
function regular(file,{missing=false,bigint=false}={}) {
  const stat=statOrNull(file,bigint?{bigint:true}:undefined);
  if(!stat&&missing)return null;
  if(!stat)throw new Error('媒体文件缺失');
  if(stat.isSymbolicLink()||!stat.isFile()||stat.nlink!==(bigint?1n:1))throw new Error('媒体文件不是安全的自有普通文件');
  return stat;
}
function safeDirectories(directory,create=false) {
  const root=path.parse(directory).root,parts=directory.slice(root.length).split(path.sep).filter(Boolean);
  let current=root;
  for(const part of parts){current=path.join(current,part);let stat=statOrNull(current);if(!stat&&create){fs.mkdirSync(current);stat=fs.lstatSync(current);}if(stat&&(stat.isSymbolicLink()||!stat.isDirectory()))throw new Error('媒体目录不能是符号链接或junction');}
}
function safeLegacy(value) {
  if(!record(value)||Reflect.ownKeys(value).some(key=>!Object.hasOwn(Object.getOwnPropertyDescriptor(value,key),'value')))throw new Error('旧媒体记录无效');
  return clone(value);
}

class TaskMediaStore {
  constructor({directory,readOnly=false}={}) {
    if(typeof directory!=='string'||!path.isAbsolute(directory)||directory.includes('\0'))throw new Error('媒体库需要绝对路径');
    this.directory=path.resolve(directory);this.assetDirectory=path.join(this.directory,'assets');this.tempDirectory=path.join(this.directory,'tmp');this.indexFile=path.join(this.directory,'index.json');
    this.readOnly=readOnly===true;this.drafts=new Map();this.inflight=new Set();this.assets=new Map();this.submitLeases=new Map();
    this.assertLayout(!this.readOnly);
    const stat=regular(this.indexFile,{missing:true});
    if(stat){
      if(stat.size>MAX_INDEX_BYTES)throw new Error('媒体索引过大，已保留原件');
      let state;try{state=JSON.parse(fs.readFileSync(this.indexFile,'utf8'));}catch{throw new Error('媒体索引损坏，已保留原件');}
      if(!record(state)||Reflect.ownKeys(state).length!==2||state.version!==1||!Array.isArray(state.assets)||state.assets.length>MAX_ASSETS)throw new Error('媒体索引格式无效，已保留原件');
      for(const value of state.assets){metadata(value,{asset:true});if(this.assets.has(value.assetId))throw new Error('媒体索引重复，已保留原件');this.assets.set(value.assetId,clone(value));}
    }
  }
  assertLayout(create=false){for(const directory of [this.directory,this.assetDirectory,this.tempDirectory])safeDirectories(directory,create);}
  assertWritable(){if(this.readOnly)throw new Error('只读检查期间不能改写媒体库');this.assertLayout(true);}
  persist(assets) {
    this.assertWritable();regular(this.indexFile,{missing:true});
    if(assets.size>MAX_ASSETS)throw new Error(`媒体资产不能超过${MAX_ASSETS}项`);
    const body=JSON.stringify({version:1,assets:[...assets.values()]},null,2);if(Buffer.byteLength(body)>MAX_INDEX_BYTES)throw new Error('媒体索引超过32MiB');
    const temp=path.join(this.tempDirectory,`index-${randomUUID()}.tmp`);let fd;
    try{fd=fs.openSync(temp,'wx',0o600);fs.writeFileSync(fd,body);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;this.assertLayout();regular(this.indexFile,{missing:true});renameFileSync(temp,this.indexFile);}
    finally{if(fd!==undefined)fs.closeSync(fd);this.unlinkOwned(temp);}
  }
  unlinkOwned(file){this.assertLayout();if(regular(file,{missing:true}))fs.unlinkSync(file);}
  draft(draftId){identifier(draftId,'草稿ID');const draft=this.drafts.get(draftId);if(!draft)throw abortError();return draft;}
  validatedList(mediaList) {
    if(!Array.isArray(mediaList)||mediaList.length>MAX_ITEMS)throw new Error('媒体列表不能超过50项（当前本地实现限制）');
    return mediaList.map(value=>Object.hasOwn(value||{},'assetId')?clone(metadata(value)):safeLegacy(value));
  }
  beginDraft({accountId,mediaList=[]}={}) {
    if(typeof accountId!=='string'||!accountId.trim()||accountId.length>128||/[\0-\x1f]/.test(accountId))throw new Error('媒体草稿账号无效');
    const refs=this.validatedList(mediaList),draftId=randomUUID(),items=refs.map(ref=>({itemId:ref.assetId?ref.id:randomUUID(),ref}));
    if(new Set(items.map(item=>item.itemId)).size!==items.length)throw new Error('媒体项ID重复');
    this.drafts.set(draftId,{accountId,items,imports:new Set()});return this.snapshot(draftId);
  }
  view(ref,itemId) {
    if(!Object.hasOwn(ref,'assetId'))return{id:itemId,name:typeof ref.name==='string'?ref.name.slice(0,255):'旧媒体',type:typeof ref.type==='string'&&/^(image|video)\/[a-z0-9.+-]{1,60}$/.test(ref.type)?ref.type:'',size:Number.isSafeInteger(ref.size)&&ref.size>=0?ref.size:0,legacy:true,available:false,previewable:false,error:'旧媒体没有本地资产，无法预览；可删除后重新添加'};
    let error='';
    try{const stored=this.assets.get(ref.assetId);if(!stored||['name','type','size','sha256'].some(key=>stored[key]!==ref[key]))throw new Error('媒体资产元数据缺失或不匹配');this.assetPath(ref.assetId);}catch(cause){error=cause.message;}
    return{...clone(ref),id:itemId,legacy:false,available:!error,previewable:!error&&PREVIEW_TYPES.has(ref.type),sendable:SEND_TYPES.includes(ref.type),error};
  }
  snapshot(draftId){const draft=this.draft(draftId);return{draftId,accountId:draft.accountId,mediaList:draft.items.map(item=>this.view(item.ref,item.itemId)),importing:draft.imports.size>0};}
  viewDraftAsset(draftId,assetId){
    identifier(assetId);const item=this.draft(draftId).items.find(item=>item.ref.assetId===assetId);
    if(!item)throw new Error('媒体预览不可用');
    return this.view(item.ref,item.itemId);
  }
  describe(mediaList){return this.validatedList(mediaList).map(ref=>this.view(ref,ref.assetId?ref.id:randomUUID()));}
  references(draftId){const draft=this.draft(draftId);if(draft.imports.size)throw new Error('媒体仍在导入，请等待完成');return clone(draft.items.map(item=>item.ref));}
  remove(draftId,itemId){const draft=this.draft(draftId);identifier(itemId,'媒体项ID');const index=draft.items.findIndex(item=>item.itemId===itemId);if(index<0)throw new Error('媒体项不存在');draft.items.splice(index,1);return this.snapshot(draftId);}
  close(draftId){const draft=this.drafts.get(draftId);if(!draft)return{closed:true};this.drafts.delete(draftId);for(const controller of draft.imports)controller.abort(abortError());return{closed:true};}
  assetPath(assetId) {
    identifier(assetId);this.assertLayout();const asset=this.assets.get(assetId);if(!asset)throw new Error('媒体资产元数据缺失');
    const file=path.join(this.assetDirectory,assetId+asset.extension),stat=regular(file);
    if(stat.size!==asset.size)throw new Error('媒体文件大小与元数据不符');return file;
  }
  openStream(assetId,{start,end,chunkSize}={}) {
    const file=this.assetPath(assetId),before=regular(file),fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
    try{const actual=fs.fstatSync(fd);if(!actual.isFile()||actual.nlink!==1||actual.size!==before.size||actual.dev!==before.dev||actual.ino!==before.ino)throw new Error('媒体文件在读取前发生变化');
      if(start!==undefined&&(!Number.isSafeInteger(start)||start<0||start>=actual.size)||end!==undefined&&(!Number.isSafeInteger(end)||end<(start||0)||end>=actual.size))throw new Error('媒体读取范围无效');
      if(chunkSize!==undefined&&(!Number.isSafeInteger(chunkSize)||chunkSize<4096||chunkSize>1024*1024))throw new Error('媒体读取块大小无效');
      return fs.createReadStream(file,{fd,autoClose:true,...(start===undefined?{}:{start}),...(end===undefined?{}:{end}),...(chunkSize===undefined?{}:{highWaterMark:chunkSize})});
    }catch(error){fs.closeSync(fd);throw error;}
  }
  submissionIdentity(ref) {
    metadata(ref);const asset=this.assets.get(ref.assetId);
    if(!asset||['name','type','size','sha256'].some(key=>asset[key]!==ref[key]))throw new Error('媒体资产元数据缺失或不匹配');
    const stat=regular(this.assetPath(ref.assetId),{bigint:true});
    if(stat.size!==BigInt(ref.size))throw new Error('媒体文件大小与元数据不符');
    // Immutable guest Files may be reused only while the owned source keeps
    // this identity. No path or file contents leave the main process here.
    return createHash('sha256').update([stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':')).digest('hex');
  }
  async *submissionChunks(ref,{signal}={}) {
    // Only persisted owned bytes are streamed. Consumers must finish the
    // generator (including its digest check) before any native upload/commit.
    metadata(ref);const asset=this.assets.get(ref.assetId);
    if(!asset||['name','type','size','sha256'].some(key=>asset[key]!==ref[key]))throw new Error('媒体资产元数据缺失或不匹配');
    if(signal?.aborted)throw abortError();
    this.submitLeases.set(ref.assetId,(this.submitLeases.get(ref.assetId)||0)+1);
    let stream,bytes=0;const hash=createHash('sha256'),abort=()=>stream?.destroy(abortError());
    try{
      stream=this.openStream(ref.assetId,{chunkSize:1024*1024});signal?.addEventListener('abort',abort,{once:true});
      for await(const chunk of stream){if(signal?.aborted)throw abortError();bytes+=chunk.length;if(bytes>ref.size)throw new Error('媒体文件大小已变化');hash.update(chunk);yield chunk;}
      if(signal?.aborted)throw abortError();
      if(bytes!==ref.size||hash.digest('hex')!==ref.sha256)throw new Error('媒体文件内容摘要不匹配，未开始上传');
    }finally{signal?.removeEventListener('abort',abort);stream?.destroy();const leases=this.submitLeases.get(ref.assetId)||0;if(leases>1)this.submitLeases.set(ref.assetId,leases-1);else this.submitLeases.delete(ref.assetId);}
  }
  async importFile(draftId,trustedNativePickerPath,{signal}={}) {
    this.assertWritable();const draft=this.draft(draftId);
    if(this.assets.size>=MAX_ASSETS)throw new Error(`媒体资产不能超过${MAX_ASSETS}项，请先清理无引用资产`);
    if(draft.imports.size)throw new Error('当前媒体仍在导入，请等待完成');
    if(draft.items.length+draft.imports.size>=MAX_ITEMS)throw new Error('媒体列表不能超过50项（当前本地实现限制）');
    if(typeof trustedNativePickerPath!=='string'||!path.isAbsolute(trustedNativePickerPath)||trustedNativePickerPath.includes('\0'))throw new Error('媒体导入需要原生选择器返回的绝对路径');
    const source=path.resolve(trustedNativePickerPath),relative=path.relative(this.directory,source);
    if(relative===''||!relative.startsWith(`..${path.sep}`)&&relative!=='..'&&!path.isAbsolute(relative))throw new Error('不能从媒体库内部再次选择源文件');
    const name=filename(path.basename(source)),extension=path.extname(name).toLowerCase(),type=TYPES[extension];
    if(!SEND_TYPES.includes(type))throw new Error('该附件格式暂不支持发送；请选择 PNG/JPEG/GIF/WebP 图片或 MP4/MOV/WebM 视频');
    const controller=new AbortController(),onAbort=()=>controller.abort(abortError());if(signal?.aborted)throw abortError();signal?.addEventListener('abort',onAbort,{once:true});draft.imports.add(controller);
    const token=randomUUID(),temp=path.join(this.tempDirectory,`copy-${token}.part`);this.inflight.add(temp);let handle,finalFile,failure,committed=false;
    const current=()=>{if(controller.signal.aborted||this.drafts.get(draftId)!==draft)throw abortError();};
    try{
      current();const initial=regular(source);if(initial.size<1||initial.size>MAX_FILE_BYTES)throw new Error('单个媒体文件须为1字节至100MiB');
      handle=await fsp.open(source,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));const opened=await handle.stat();
      if(!opened.isFile()||opened.dev!==initial.dev||opened.ino!==initial.ino||opened.size!==initial.size)throw new Error('媒体源文件在读取前发生变化');
      const hash=createHash('sha256'),headers=[];let bytes=0,headerBytes=0;
      const inspect=new Transform({transform(chunk,encoding,done){bytes+=chunk.length;if(bytes>MAX_FILE_BYTES)return done(new Error('媒体文件超过100MiB'));hash.update(chunk);if(headerBytes<4096){const part=chunk.subarray(0,4096-headerBytes);headers.push(Buffer.from(part));headerBytes+=part.length;}done(null,chunk);}});
      await pipeline(handle.createReadStream({autoClose:false}),inspect,fs.createWriteStream(temp,{flags:'wx',mode:0o600}),{signal:controller.signal});
      const after=await handle.stat();await handle.close();handle=undefined;current();
      if(bytes!==initial.size||after.size!==initial.size||after.mtimeMs!==opened.mtimeMs||after.ctimeMs!==opened.ctimeMs)throw new Error('媒体源文件在导入时发生变化，请重新选择');
      checkType(Buffer.concat(headers),type);this.assertLayout();regular(temp);const copied=await fsp.open(temp,'r+');try{await copied.sync();}finally{await copied.close();}current();
      const assetId=randomUUID(),asset={assetId,name,type,size:bytes,sha256:hash.digest('hex'),extension,createdAt:Date.now()};metadata(asset,{asset:true});
      finalFile=path.join(this.assetDirectory,assetId+extension);if(statOrNull(finalFile))throw new Error('媒体资产ID冲突');renameFileSync(temp,finalFile);current();
      const next=new Map(this.assets);next.set(assetId,asset);this.persist(next);this.assets=next;committed=true;
      const ref={id:randomUUID(),assetId,name,type,size:bytes,sha256:asset.sha256};draft.items.push({itemId:ref.id,ref});
      draft.imports.delete(controller);return this.snapshot(draftId);
    }catch(error){failure=controller.signal.aborted||this.drafts.get(draftId)!==draft?abortError():error;throw failure;}
    finally{
      let cleanupError;try{if(handle)await handle.close();}catch(error){cleanupError=error;}
      draft.imports.delete(controller);signal?.removeEventListener('abort',onAbort);this.inflight.delete(temp);
      for(const file of [temp,...(finalFile&&!committed?[finalFile]:[])])try{this.unlinkOwned(file);}catch(error){cleanupError||=error;}
      if(cleanupError){if(failure)failure.cleanupFailed=true;else throw cleanupError;}
    }
  }
  collect(retainedRefs) {
    this.assertWritable();let lists;const retained=new Set();
    if(Array.isArray(retainedRefs)&&retainedRefs.length<=50000)lists=retainedRefs.map(ref=>[ref]);
    else if(record(retainedRefs)&&Array.isArray(retainedRefs.jobs)&&retainedRefs.jobs.length<=1000){
      lists=[];
      for(const job of retainedRefs.jobs){
        if(!record(job)||!Array.isArray(job.mediaList)||job.membersRecord!==undefined&&!Array.isArray(job.membersRecord))throw new Error('清理需要完整任务快照');
        lists.push(job.mediaList);
        for(const archive of job.membersRecord||[]){
          if(!record(archive)||archive.mediaList!==undefined&&!Array.isArray(archive.mediaList))throw new Error('清理需要完整归档媒体快照');
          if(archive.mediaList!==undefined){lists.push(archive.mediaList);continue;}
          if(!Array.isArray(archive.members))throw new Error('清理需要完整归档媒体快照');
          // Old histories did not retain mediaList. Known submitted receipts
          // may retain only indexed owned assets, never paths from old data.
          for(const member of archive.members){
            if(!record(member)||member.mediaResults!==undefined&&!Array.isArray(member.mediaResults))throw new Error('清理需要完整归档媒体快照');
            for(const receipt of member.mediaResults||[])if(receipt?.status==='submitted'&&typeof receipt.messageId==='string'&&receipt.messageId&&this.assets.has(receipt.assetId))retained.add(receipt.assetId);
          }
        }
      }
    }
    else throw new Error('清理需要完整任务快照或完整媒体引用列表');
    for(const list of lists)for(const ref of this.validatedList(list))if(ref.assetId)retained.add(ref.assetId);
    for(const draft of this.drafts.values())for(const item of draft.items)if(item.ref.assetId)retained.add(item.ref.assetId);
    for(const assetId of this.submitLeases.keys())retained.add(assetId);
    const removed=[],errors=[],next=new Map(this.assets);
    for(const [assetId,asset] of this.assets)if(!retained.has(assetId)){
      try{this.unlinkOwned(path.join(this.assetDirectory,assetId+asset.extension));next.delete(assetId);removed.push(assetId);}catch{errors.push({assetId,error:'媒体资产清理失败，已保留记录'});}
    }
    if(removed.length){this.persist(next);this.assets=next;}
    let temporaryRemoved=0;
    for(const name of fs.readdirSync(this.tempDirectory))if(/^(?:copy-.+\.part|index-.+\.tmp)$/.test(name)&&UUID.test(name.replace(/^(?:copy-|index-)/,'').replace(/\.(?:part|tmp)$/, ''))){
      const file=path.join(this.tempDirectory,name);if(this.inflight.has(file))continue;
      try{this.unlinkOwned(file);temporaryRemoved++;}catch{errors.push({error:'临时媒体清理失败，已保留文件'});}
    }
    return{removed,temporaryRemoved,errors};
  }
}

module.exports={TaskMediaStore,MAX_FILE_BYTES,MAX_ITEMS,SUPPORTED_EXTENSIONS:Object.freeze(Object.keys(TYPES).filter(extension=>SEND_TYPES.includes(TYPES[extension])).map(extension=>extension.slice(1)))};
