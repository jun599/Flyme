'use strict';
// Bind each grant to the requesting origin and individual media capability.
function permissionScope(contents,permission,details={}) {
  if (!contents||contents.isDestroyed()||!['media','notifications'].includes(permission)||details.isMainFrame===false) return null;
  try {
    const topURL=contents.getURL(),top=new URL(topURL),request=new URL(details.requestingUrl??topURL);
    if (!['http:','https:'].includes(top.protocol)||request.origin!==top.origin) return null;
    if (details.securityOrigin&&new URL(details.securityOrigin).origin!==top.origin) return null;
    const types=permission==='media'?details.mediaTypes??(details.mediaType?[details.mediaType]:[]):[];
    if(permission==='media'&&(!types.length||types.some(type=>!['audio','video'].includes(type))))return null;
    return {origin:request.origin,topURL,keys:permission==='media'?[...new Set(types)].map(type=>`${request.origin}:media:${type}`):[`${request.origin}:notifications`]};
  }catch{return null;}
}
function clipboardWriteScope(contents,platform,details={}) {
  if(!contents||contents.isDestroyed()||details.isMainFrame!==true)return null;
  const origin=['whatsapp','whatsapp-pure'].includes(platform)?'https://web.whatsapp.com':['telegram-k','telegram-z'].includes(platform)?'https://web.telegram.org':null;
  if(!origin)return null;
  try {
    if(new URL(contents.getURL()).origin!==origin||new URL(details.requestingUrl).origin!==origin)return null;
    return origin;
  }catch{return null;}
}
module.exports={permissionScope,clipboardWriteScope};
