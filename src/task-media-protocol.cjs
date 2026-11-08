'use strict';

const {Readable,PassThrough}=require('node:stream');
const {MAX_FILE_BYTES}=require('./task-media-store.cjs');

const MEDIA_SCHEME='free-task-media';
const UUID='[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
// Match the original string, before URL parsing can normalize ../ or escapes.
const PREVIEW_URL=new RegExp(`^${MEDIA_SCHEME}://preview/(${UUID})/(${UUID})$`);
const TYPES=new Set(['image/png','image/jpeg','image/gif','image/webp','image/bmp','image/avif','image/vnd.microsoft.icon','video/mp4','video/quicktime','video/webm']);
const SECURITY_HEADERS=Object.freeze({
  'cache-control':'no-store',
  'x-content-type-options':'nosniff',
  'content-security-policy':"default-src 'none'; script-src 'none'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; sandbox"
});

function emptyResponse(status,headers={}) {
  return new Response(null,{status,headers:{...SECURITY_HEADERS,'content-type':'text/plain; charset=utf-8','content-length':'0',...headers}});
}

function byteRange(value,size) {
  if(value===null||value===undefined)return null;
  const match=typeof value==='string'&&/^bytes=(\d*)-(\d*)$/.exec(value);
  if(!match||!match[1]&&!match[2])throw new Error('Invalid range');
  const first=match[1]===''?null:Number(match[1]),last=match[2]===''?null:Number(match[2]);
  if(first!==null&&(!Number.isSafeInteger(first)||first>=size)||last!==null&&!Number.isSafeInteger(last))throw new Error('Invalid range');
  if(first===null){if(last===0)throw new Error('Invalid range');return{start:Math.max(0,size-last),end:size-1};}
  if(last!==null&&last<first)throw new Error('Invalid range');
  return{start:first,end:last===null?size-1:Math.min(last,size-1)};
}

function responseStream(source,signal) {
  // File-system errors can contain local paths. Only a fixed error crosses into
  // the protocol response; cancellation also closes the owned input stream.
  const relay=new PassThrough();
  const abort=()=>relay.destroy(new Error('媒体预览读取已取消'));
  source.once('error',()=>relay.destroy(new Error('媒体预览读取失败')));
  relay.once('close',()=>{signal?.removeEventListener('abort',abort);source.destroy();});
  if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
  source.pipe(relay);
  return Readable.toWeb(relay);
}

function createTaskMediaHandler({resolvePreview}={}) {
  if(typeof resolvePreview!=='function')throw new TypeError('resolvePreview is required');
  return request=>{
    // Electron 44.4.3 attaches this trusted string from request_initiator's
    // Serialize(). Opaque origins serialize as the string "null"; browser-
    // initiated requests have no property. Never substitute referrer here.
    // Register this handler ONLY on the desktop default session. The active
    // draft/asset UUID pair is a second, per-dialog capability check.
    if(request?.initiatorOrigin!=='file://'&&request?.initiatorOrigin!=='null')return emptyResponse(403);
    if(request.method!=='GET'&&request.method!=='HEAD')return emptyResponse(405,{allow:'GET, HEAD'});
    const match=typeof request.url==='string'&&PREVIEW_URL.exec(request.url);
    if(!match)return emptyResponse(404);
    if(request.signal?.aborted)return emptyResponse(410);
    let preview;
    try{preview=resolvePreview(match[1],match[2]);}catch{return emptyResponse(404);}
    if(!preview||!TYPES.has(preview.type)||!Number.isSafeInteger(preview.size)||preview.size<1||preview.size>MAX_FILE_BYTES||typeof preview.openStream!=='function')return emptyResponse(404);
    let range;
    try{range=byteRange(request.headers?.get('range'),preview.size);}catch{return emptyResponse(416,{'content-range':`bytes */${preview.size}`,'accept-ranges':'bytes'});}
    const status=range?206:200,length=range?range.end-range.start+1:preview.size;
    const headers={...SECURITY_HEADERS,'content-type':preview.type,'content-length':String(length),'accept-ranges':'bytes',...(range?{'content-range':`bytes ${range.start}-${range.end}/${preview.size}`}:{})};
    if(request.method==='HEAD')return new Response(null,{status,headers});
    let source;
    try{
      source=preview.openStream(range||{});
      if(!(source instanceof Readable))throw new Error('Invalid preview stream');
      return new Response(responseStream(source,request.signal),{status,headers});
    }catch{source?.destroy?.();return emptyResponse(404);}
  };
}

module.exports={MEDIA_SCHEME,createTaskMediaHandler};
