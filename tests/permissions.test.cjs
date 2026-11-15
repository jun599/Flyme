'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {permissionScope,clipboardWriteScope,ViewPermissions,microphoneSystemMessage}=require('../src/permissions.cjs');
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

test('麦克风授权保留同源刷新与会话跳转，跨来源、关闭及新view不继承',()=>{
  let url='https://chat.example.test/one',current=true,destroyed=false;
  const wc={getURL:()=>url,isDestroyed:()=>destroyed},permissions=new ViewPermissions(wc,()=>current);
  const audio=()=>permissions.scope(wc,'media',{mediaTypes:['audio'],isMainFrame:true});
  assert.equal(permissions.allows(audio()),false);permissions.grant(audio());
  assert.equal(permissions.microphone().allowed,true);
  for(const target of [url,'https://chat.example.test/two','https://chat.example.test/two#chat']){permissions.navigate(target);url=target;assert.equal(permissions.allows(audio()),true);}
  assert.equal(permissions.allows(permissions.scope(wc,'media',{mediaTypes:['video']})),false);
  assert.equal(permissions.scope({...wc},'media',{mediaTypes:['audio']}),null);
  current=false;assert.equal(permissions.microphone().available,false);assert.throws(()=>permissions.grant(permissionScope(wc,'media',{mediaTypes:['audio']})),/已变化/);current=true;
  permissions.navigate('https://other.example.test/');url='https://other.example.test/';assert.equal(permissions.allows(audio()),false);
  permissions.navigate('https://chat.example.test/');url='https://chat.example.test/';assert.equal(permissions.allows(audio()),false);
  permissions.grant(audio());permissions.revokeMicrophone();assert.equal(permissions.allows(audio()),false);
  permissions.grant(audio());permissions.close();assert.equal(permissions.microphone().available,false);
  assert.equal(new ViewPermissions(wc,()=>true).microphone().allowed,false);
  destroyed=true;assert.equal(new ViewPermissions(wc,()=>true).microphone().available,false);
});

test('媒体检查保留两个来源字段校验，不用已授权音频放行未知能力或跨站子frame',()=>{
  for(const patch of [{mediaType:'unknown'},{mediaType:undefined},{isMainFrame:false},{requestingOrigin:'https://other.test/'},{securityOrigin:'https://other.test/'},{embeddingOrigin:'https://other.test/'}]){
    assert.equal(permissionScope(contents,'media',{mediaType:'audio',isMainFrame:true,...patch}),null);
  }
  assert.match(microphoneSystemMessage('denied'),/Windows 已阻止/);
  assert.match(microphoneSystemMessage('restricted'),/允许桌面应用访问/);
  assert.match(microphoneSystemMessage('granted'),/尚未检测/);
  assert.match(microphoneSystemMessage('unknown'),/不代表设备可用/);
  assert.throws(()=>microphoneSystemMessage('unexpected'),/无法识别/);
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

test('四种官方账号默认允许音频，无需逐账号授权；镜头、通知及其他来源仍独立',()=>{
  for(const [platform,origin]of [['whatsapp','https://web.whatsapp.com'],['whatsapp-pure','https://web.whatsapp.com'],['telegram-k','https://web.telegram.org'],['telegram-z','https://web.telegram.org']]){
    let url=origin+'/public-chat',current=true;
    const wc={getURL:()=>url,isDestroyed:()=>false},p=new ViewPermissions(wc,()=>current,platform);
    const audio=()=>p.scope(wc,'media',{mediaTypes:['audio'],isMainFrame:true});
    assert.equal(p.microphone().automatic,true);assert.equal(p.allows(audio()),true);
    assert.equal(p.allows(p.scope(wc,'media',{mediaTypes:['video']})),false);
    assert.equal(p.allows(p.scope(wc,'media',{mediaTypes:['audio','video']})),false);
    assert.equal(p.allows(p.scope(wc,'notifications',{})),false);
    for(const target of [url,origin+'/next',origin+'/next#chat']){p.navigate(target);url=target;assert.equal(p.microphone().allowed,true);}
    current=false;assert.equal(p.microphone().allowed,false);current=true;
    p.navigate('https://other.invalid/');url='https://other.invalid/';assert.equal(p.microphone().allowed,false);assert.equal(p.microphone().automatic,false);
    p.navigate(origin);url=origin;assert.equal(p.microphone().allowed,true);
    p.close();assert.equal(p.microphone().available,false);
    assert.equal(new ViewPermissions(wc,()=>true,platform).microphone().allowed,true);
    assert.equal(new ViewPermissions(wc,()=>true,'custom').microphone().allowed,false);
    url=origin+'.example/';assert.equal(new ViewPermissions(wc,()=>true,platform).microphone().allowed,false);
    url=origin.replace('https:','http:');assert.equal(new ViewPermissions(wc,()=>true,platform).microphone().allowed,false);
  }
});

test('默认麦克风可临时停用，刷新与离站返回不撤销用户停用；恢复和新view回到默认',()=>{
  let url='https://web.whatsapp.com/one';const wc={getURL:()=>url,isDestroyed:()=>false},p=new ViewPermissions(wc,()=>true,'whatsapp');
  p.revokeMicrophone();assert.equal(p.microphone().allowed,false);assert.equal(p.microphone().revision,1);p.revokeMicrophone();assert.equal(p.microphone().revision,1);
  for(const next of ['https://web.whatsapp.com/two','https://other.invalid/','https://web.whatsapp.com/three']){p.navigate(next);url=next;assert.equal(p.microphone().allowed,false);}
  p.grant(p.scope(wc,'media',{mediaTypes:['audio']}));assert.equal(p.microphone().allowed,true);assert.equal(p.microphone().revision,2);
  p.grant(p.scope(wc,'media',{mediaTypes:['audio']}));assert.equal(p.microphone().revision,2);
  p.revokeMicrophone();assert.equal(new ViewPermissions(wc,()=>true,'whatsapp').microphone().allowed,true);
});
