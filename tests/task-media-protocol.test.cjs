'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {Readable}=require('node:stream');
const {randomUUID}=require('node:crypto');
const {TaskMediaStore,MAX_FILE_BYTES}=require('../src/task-media-store.cjs');
const {MEDIA_SCHEME,createTaskMediaHandler}=require('../src/task-media-protocol.cjs');

const draftId=randomUUID(),assetId=randomUUID(),url=`${MEDIA_SCHEME}://preview/${draftId}/${assetId}`;
const bytes=Buffer.from('public-media-bytes-0123456789');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function request(options={}) {
  return{url:options.url??url,method:options.method??'GET',initiatorOrigin:Object.hasOwn(options,'origin')?options.origin:'file://',headers:new Headers(options.range===undefined?{}:{range:options.range}),signal:options.signal,referrer:options.referrer??''};
}
function fixture(t) {
  const base=path.resolve(__dirname,'../output/task-media-protocol');fs.mkdirSync(base,{recursive:true});
  const directory=fs.mkdtempSync(path.join(base,'run-')),file=path.join(directory,'public.bin');fs.writeFileSync(file,bytes);
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const calls=[],sources=[];
  const handler=createTaskMediaHandler({resolvePreview:(draft,asset)=>{
    assert.equal(draft,draftId);assert.equal(asset,assetId);calls.push('resolve');
    return{type:'video/mp4',size:bytes.length,openStream:range=>{calls.push(range);const source=fs.createReadStream(file,range);sources.push(source);return source;}};
  }});
  return{handler,calls,sources,file};
}

test('协议完整GET流式读取自有文件，固定MIME/长度/安全头且不返回本地路径',async t=>{
  const h=fixture(t),response=h.handler(request());
  assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'video/mp4');assert.equal(response.headers.get('content-length'),String(bytes.length));assert.equal(response.headers.get('accept-ranges'),'bytes');
  assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(response.headers.get('x-content-type-options'),'nosniff');assert.match(response.headers.get('content-security-policy'),/script-src 'none'/);assert.match(response.headers.get('content-security-policy'),/sandbox/);
  assert.equal(response.headers.has('access-control-allow-origin'),false);assert.equal([...response.headers.values()].some(value=>value.includes(h.file)),false);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);assert.deepEqual(h.calls,['resolve',{}]);await tick();assert.equal(h.sources[0].destroyed,true);
});

test('HEAD保留完整及Range元数据但不打开文件流',async t=>{
  const h=fixture(t),full=h.handler(request({method:'HEAD'})),partial=h.handler(request({method:'HEAD',range:'bytes=2-5'}));
  assert.equal(full.status,200);assert.equal(full.headers.get('content-length'),String(bytes.length));assert.equal(await full.text(),'');
  assert.equal(partial.status,206);assert.equal(partial.headers.get('content-length'),'4');assert.equal(partial.headers.get('content-range'),`bytes 2-5/${bytes.length}`);assert.equal(await partial.text(),'');assert.deepEqual(h.calls,['resolve','resolve']);
});

test('单Range支持有界、开放、后缀及超出尾部钳制，返回精确206字节',async t=>{
  const h=fixture(t);
  for(const [range,start,end]of [['bytes=2-5',2,5],['bytes=4-',4,bytes.length-1],['bytes=-4',bytes.length-4,bytes.length-1],['bytes=2-999',2,bytes.length-1],['bytes=-999',0,bytes.length-1]]){
    const response=h.handler(request({range}));assert.equal(response.status,206,range);assert.equal(response.headers.get('content-range'),`bytes ${start}-${end}/${bytes.length}`);assert.equal(response.headers.get('content-length'),String(end-start+1));assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes.subarray(start,end+1));
  }
  await tick();assert.equal(h.sources.every(source=>source.destroyed),true);
});

test('无效或多Range返回416和总大小，完全不打开流',async t=>{
  const h=fixture(t);
  for(const range of ['','bytes=-','bytes=-0','bytes=5-2',`bytes=${bytes.length}-`,'bytes=0-1,3-4','items=1-2','bytes=1 -2','bytes=+1-2','bytes=99999999999999999999999999-','bytes=0-99999999999999999999999999']){
    const response=h.handler(request({range}));assert.equal(response.status,416,range);assert.equal(response.headers.get('content-range'),`bytes */${bytes.length}`);assert.equal(await response.text(),'');
  }
  assert.equal(h.sources.length,0);
});

test('只接受可信initiatorOrigin字符串，不以referrer替代；浏览器导航和JS null均拒绝',async t=>{
  const h=fixture(t);
  for(const origin of [undefined,null,'','https://web.whatsapp.com','https://example.test','file:///D:/free2号/src/renderer/index.html',`https://example.test/${draftId}`]){
    const response=h.handler(request({origin,referrer:'file:///D:/free2号/src/renderer/index.html'}));assert.equal(response.status,403);assert.equal(await response.text(),'');
  }
  assert.equal(h.calls.length,0);
  const response=h.handler(request({origin:'null'}));assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes);await tick();
});

test('URL只接受原始规范UUID路径，拒绝解析器可归一化的逃逸或附加字段',async t=>{
  const h=fixture(t);
  for(const invalid of [
    `${url}?x=1`,`${url}#x`,`${url}/`,`${url}/extra`,url.replace('://preview/', '://preview:123/'),url.replace('://preview/', '://user@preview/'),url.replace('://preview/', '://other/'),url.replace('://preview/', '://PREVIEW/'),url.replace(MEDIA_SCHEME,'https'),
    `${MEDIA_SCHEME}://preview/x/../${draftId}/${assetId}`,`${MEDIA_SCHEME}://preview/%2e%2e/${draftId}/${assetId}`,url.replace(draftId,encodeURIComponent('/'+draftId)),url.replace(draftId,'not-a-uuid'),url.replace(draftId,draftId.toUpperCase()),url.replace(draftId,'00000000-0000-1000-8000-000000000000'),url.replace('://preview/', '://preview\\'),`${url}\n`
  ]){const response=h.handler(request({url:invalid}));assert.equal(response.status,404,invalid);assert.equal(await response.text(),'');}
  assert.equal(h.calls.length,0);
});

test('非GET/HEAD请求405并明确允许方法，不读资产',async t=>{
  const h=fixture(t);
  for(const method of ['POST','PUT','DELETE','OPTIONS','get']){const response=h.handler(request({method}));assert.equal(response.status,405);assert.equal(response.headers.get('allow'),'GET, HEAD');}
  assert.equal(h.calls.length,0);
});

test('未知/过期/损坏资产和非预览格式统一拒绝，异常正文不泄漏路径',async()=>{
  for(const preview of [null,{type:'image/svg+xml',size:1,openStream:()=>assert.fail('SVG opened')},{type:'text/html',size:1,openStream:()=>assert.fail('HTML opened')},{type:'image/png',size:0,openStream:()=>{}},{type:'image/png',size:MAX_FILE_BYTES+1,openStream:()=>{}},{type:'image/png',size:1.5,openStream:()=>{}},{type:'image/png',size:1,openStream:null}]){
    const response=createTaskMediaHandler({resolvePreview:()=>preview})(request());assert.equal(response.status,404);assert.equal(await response.text(),'');
  }
  const response=createTaskMediaHandler({resolvePreview:()=>{throw new Error('D:\\private\\secret.png');}})(request());assert.equal(response.status,404);assert.equal(await response.text(),'');
  assert.throws(()=>createTaskMediaHandler({}),/resolvePreview/);
});

test('真实媒体库活动草稿可读，删除或关闭草稿后同一预览URL立即失效',async t=>{
  const base=path.resolve(__dirname,'../output/task-media-protocol');fs.mkdirSync(base,{recursive:true});const directory=fs.mkdtempSync(path.join(base,'owned-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const source=path.join(directory,'public.png'),png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');fs.writeFileSync(source,png);
  const store=new TaskMediaStore({directory:path.join(directory,'media')}),draft=store.beginDraft({accountId:'public-account'});const imported=await store.importFile(draft.draftId,source),item=imported.mediaList[0];
  const handler=createTaskMediaHandler({resolvePreview:(currentDraft,asset)=>{const value=store.snapshot(currentDraft).mediaList.find(entry=>entry.assetId===asset&&entry.available&&entry.previewable);if(!value)throw new Error('unavailable');return{type:value.type,size:value.size,openStream:options=>store.openStream(asset,options)};}});
  const refs=store.references(draft.draftId),ownedURL=`${MEDIA_SCHEME}://preview/${draft.draftId}/${item.assetId}`,response=handler(request({url:ownedURL}));assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),png);await tick();
  store.remove(draft.draftId,item.id);assert.equal(handler(request({url:ownedURL})).status,404);
  const savedDraft=store.beginDraft({accountId:'public-account',mediaList:refs});
  const savedURL=`${MEDIA_SCHEME}://preview/${savedDraft.draftId}/${item.assetId}`;assert.equal(handler(request({url:savedURL,method:'HEAD'})).status,200);store.close(savedDraft.draftId);assert.equal(handler(request({url:savedURL})).status,404);
});

test('100MiB资产按Range取尾部且不整体缓冲，取消完整响应关闭输入流',async t=>{
  const h=fixture(t),fd=fs.openSync(h.file,'r+');fs.ftruncateSync(fd,MAX_FILE_BYTES);fs.writeSync(fd,Buffer.from('TAIL'),0,4,MAX_FILE_BYTES-4);fs.closeSync(fd);
  const streams=[],handler=createTaskMediaHandler({resolvePreview:()=>({type:'video/mp4',size:MAX_FILE_BYTES,openStream:options=>{const source=fs.createReadStream(h.file,{...options,highWaterMark:1024});streams.push(source);return source;}})});
  const tail=handler(request({range:'bytes=-4'}));assert.equal(tail.status,206);assert.equal(await tail.text(),'TAIL');await tick();
  const response=handler(request()),reader=response.body.getReader();const first=await reader.read();assert.equal(first.done,false);assert.ok(first.value.byteLength<=1024);await reader.cancel();await tick();assert.equal(streams.every(stream=>stream.destroyed),true);
});

test('请求中止关闭流，底层异步错误只暴露固定错误',async()=>{
  let source;
  const controller=new AbortController(),handler=createTaskMediaHandler({resolvePreview:()=>({type:'image/png',size:100,openStream:()=>{source=new Readable({read(){}});return source;}})});
  const response=handler(request({signal:controller.signal})),reader=response.body.getReader(),pending=reader.read();controller.abort();await assert.rejects(pending,error=>error.message==='媒体预览读取已取消');await tick();assert.equal(source.destroyed,true);
  const already=new AbortController();already.abort();assert.equal(handler(request({signal:already.signal})).status,410);
  const failed=handler(request()),failedRead=failed.text();source.destroy(new Error('D:\\private\\never-show.png'));await assert.rejects(failedRead,error=>error.message==='媒体预览读取失败'&&!error.message.includes('private'));
});

test('同步打开失败和错误流类型不抛出本地异常或创建成功响应',async()=>{
  for(const openStream of [()=>{throw new Error('D:\\private\\never-show.png');},()=>Buffer.from('not a stream')]){
    const response=createTaskMediaHandler({resolvePreview:()=>({type:'image/png',size:1,openStream})})(request());assert.equal(response.status,404);assert.equal(await response.text(),'');
  }
});
