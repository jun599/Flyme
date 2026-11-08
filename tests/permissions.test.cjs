'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {permissionScope,clipboardWriteScope}=require('../src/permissions.cjs');
const contents={isDestroyed:()=>false,getURL:()=> 'https://chat.example.test/conversation'};
test('权限绑定实际来源、顶层frame和具体媒体类型，未知请求拒绝',()=>{
  const scope=permissionScope(contents,'media',{isMainFrame:true,requestingUrl:contents.getURL(),mediaTypes:['audio']});
  assert.deepEqual(scope.keys,['https://chat.example.test:media:audio']);
  assert.equal(permissionScope(contents,'media',{isMainFrame:false,requestingUrl:'https://other.example.test/',mediaTypes:['audio']}),null);
  assert.equal(permissionScope(contents,'media',{requestingUrl:'https://other.example.test/',mediaTypes:['video']}),null);
  assert.equal(permissionScope(contents,'media',{}),null);
  assert.equal(permissionScope(contents,'display-capture',{mediaTypes:['video']}),null);
  assert.equal(permissionScope(null,'notifications',{}),null);
  assert.notDeepEqual(scope.keys,permissionScope(contents,'media',{mediaTypes:['video']}).keys);
});

test('网页剪贴板写入仅识别WA/TG官方HTTPS顶层来源，不创建读取权限',()=>{
  assert.equal(typeof clipboardWriteScope,'function');
  for(const [platform,origin]of [['whatsapp','https://web.whatsapp.com'],['whatsapp-pure','https://web.whatsapp.com'],['telegram-k','https://web.telegram.org'],['telegram-z','https://web.telegram.org']]){
    const wc={isDestroyed:()=>false,getURL:()=>origin+'/public-chat'},details={isMainFrame:true,requestingUrl:origin+'/public-chat'};
    assert.equal(clipboardWriteScope(wc,platform,details),origin);
    for(const patch of [{isMainFrame:false},{isMainFrame:undefined},{requestingUrl:'https://other.invalid/'},{requestingUrl:undefined},{requestingUrl:'data:text/html,x'}])assert.equal(clipboardWriteScope(wc,platform,{...details,...patch}),null);
    assert.equal(clipboardWriteScope(wc,'custom',details),null);
    assert.equal(clipboardWriteScope({...wc,isDestroyed:()=>true},platform,details),null);
    assert.equal(clipboardWriteScope({...wc,getURL:()=>origin.replace('https:','http:')},platform,details),null);
    assert.equal(permissionScope(wc,'clipboard-read',details),null);
    assert.equal(permissionScope(wc,'clipboard-sanitized-write',details),null,'No persistent permission grant through the generic check path');
  }
});
