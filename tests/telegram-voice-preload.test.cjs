'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),{randomUUID,webcrypto}=require('node:crypto');
const source=fs.readFileSync(require.resolve('../src/voice-preload.cjs'),'utf8'),pageSource=source.slice(0,source.indexOf('(function startVoiceAdapter'));
const bytes=Uint8Array.of(79,103,103,83,1),SLOT=Symbol.for('free.rebuild.voice.v1');
function fixture({bootstrap=false,currentDeployment=false,declaration='valid',corrupt=false}={}) {
  const attributes={'id':'message-42','data-message-id':'42'},calls=[],listeners=new Set(),blob=new Blob([bytes],{type:'audio/ogg'});
  const row={isConnected:true,getClientRects:()=>[{}],getAttribute:key=>attributes[key]??null,setAttribute:(key,value)=>{attributes[key]=value;},removeAttribute:key=>{delete attributes[key];},closest:()=>root};
  const root={isConnected:true,getClientRects:()=>[{}],querySelectorAll:()=>[row]};
  const media={id:'87654321',mediaType:'voice',size:bytes.length},message={id:42,chatId:'10001',isOutgoing:false,date:Math.floor(Date.now()/1000)-10,content:{voice:media}},owner={id:'70000001',isSelf:true},list={chatId:'10001',type:'thread',threadId:-1};
  const global={currentUserId:owner.id,auth:{state:'authorizationStateReady'},users:{byId:{[owner.id]:owner}}};let currentList=list,currentMessage=message;
  for(const key of ['text','body','caption','name','contact','sessionData'])Object.defineProperty(global,key,{get(){throw new Error('private/unrelated state read');}});
  for(const key of ['text','body','caption'])Object.defineProperty(message,key,{get(){throw new Error('message text read');}});
  const api={getGlobal:()=>global,getCurrentList:()=>currentList,getMessage:(_global,peer,id)=>peer==='10001'&&id===currentMessage.id?currentMessage:undefined,getVoice:msg=>msg.content.voice,getAudio:msg=>msg.content.audio,getMediaHash:(doc,target)=>'document'+doc.id+(target==='download'?'?download':''),
    callApi:async(...args)=>{calls.push(args);return {dataBlob:blob,mimeType:'audio/ogg',fullSize:bytes.length,arrayBuffer:undefined};},cancelProgress:progress=>{calls.push(['cancel',progress]);progress.isCanceled=true;},subscribe:cb=>listeners.add(cb),unsubscribe:cb=>listeners.delete(cb)};
  const window={},location={origin:'https://web.telegram.org',pathname:'/a/',href:'https://web.telegram.org/a/'};
  const assets=new Map(),imports=[],assetRequests=[];let builds,selected,namespace;
  const document={querySelectorAll:selector=>selector==='.MessageList'?[root]:!bootstrap?[]:selector.startsWith('script')?[{getAttribute:()=>declaration==='unknown'?'/a/assets/index-unknown.js':selected.entry.path}]:selector.startsWith('link')?[{getAttribute:()=>declaration==='mixed'?builds[currentDeployment?0:1].module.path:selected.module.path}]:[]};
  const context=vm.createContext({window,location,document,URL,AbortController,Blob,Uint8Array,crypto:webcrypto,Map,Set,Promise,Date,setTimeout,clearTimeout,publicImport:async url=>{imports.push(url);return namespace;},fetch:async url=>{assetRequests.push(url);const data=assets.get(new URL(url).pathname);if(!bootstrap||!data)throw new Error('unit must not download unknown assets');return{ok:true,url,headers:{get:()=>'application/javascript'},body:new Blob([data]).stream()};}});
  vm.runInContext(pageSource.replace('await import(moduleURL)','await publicImport(moduleURL)'),context);
  if(bootstrap){
    builds=JSON.parse(JSON.stringify(context.telegramVoiceDeployment()));selected=builds[currentDeployment?1:0];
    for(const value of [selected.entry,selected.module]){const data=Buffer.from('Self-authored public asset '+value.path);assets.set(value.path,data);value.bytes=data.length;value.sha256=require('node:crypto').createHash('sha256').update(data).digest('hex');}
    if(corrupt)selected.module.sha256='0'.repeat(64);
    namespace=Object.fromEntries(Object.entries(selected.exports).map(([name,alias])=>[alias,api[name]]));
    if(currentDeployment)for(const alias of Object.values(builds[0].exports))if(!Object.hasOwn(namespace,alias))Object.defineProperty(namespace,alias,{get(){throw Error('Old alias called');}});
  }
  const command=(action,anchor,automatic=false)=>context.reconcileVoiceInMainWorld({action,platform:'telegram-z',pageToken:'public-tgz-page-token',conversationId:'10001',anchor,automatic},builds);
  command('scan');if(!bootstrap)window[SLOT].native={api:api,dispose:()=>listeners.clear()};
  const notify=()=>{for(const listener of listeners)listener();};
  return {window,location,context,command,calls,row,root,attributes,media,message,global,owner,list,api,blob,listeners,notify,imports,assetRequests,builds,selected,listTo:value=>{currentList=value;},messageTo:value=>{currentMessage=value;}};
}
async function settle(h,anchor){for(let i=0;i<20;i++){await new Promise(setImmediate);const result=h.command('poll',anchor);if(result.state!=='pending')return result;}throw new Error('native test did not settle');}

test('TGZ新旧配对部署经真实摘要验证及命名映射，仅用户start下载且正常取消订阅',async()=>{
  for(const currentDeployment of [false,true]){
    const h=fixture({bootstrap:true,currentDeployment});await h.window[SLOT].bootstrap;
    const snapshot=h.command('scan');assert.equal(snapshot.state,'ready');assert.equal(snapshot.items.length,1);assert.equal(h.calls.length,0);assert.equal(h.listeners.size,1);
    assert.deepEqual(h.assetRequests,[h.location.origin+h.selected.entry.path,h.location.origin+h.selected.module.path]);assert.deepEqual(h.imports,[h.location.origin+h.selected.module.path]);
    const anchor=snapshot.items[0].anchor;h.command('start',anchor);assert.equal((await settle(h,anchor)).state,'ready');assert.equal(h.calls[0][0],'downloadMedia');
    h.command('disable');assert.equal(h.listeners.size,0);
  }
});

test('TGZ错配未知或摘要不符不会导入namespace、下载语音或建立订阅',async()=>{
  for(const options of [{declaration:'mixed'},{declaration:'unknown'},{corrupt:true}]){
    const h=fixture({bootstrap:true,currentDeployment:true,...options});await h.window[SLOT].bootstrap;
    assert.equal(h.command('scan').reason,'unsupported-native-build');assert.equal(h.imports.length,0);assert.equal(h.calls.length,0);assert.equal(h.listeners.size,0);
    if(!options.corrupt)assert.equal(h.assetRequests.length,0);
  }
});
test('TGZ精确原生owner/list/outer-row/media对象绑定；scan不下载，完整Blob才返回有界字节',async()=>{
  const h=fixture(),snapshot=h.command('scan');assert.equal(snapshot.state,'ready');assert.equal(snapshot.items.length,1);assert.equal(h.calls.length,0);const anchor=snapshot.items[0].anchor;
  h.command('start',anchor);const result=await settle(h,anchor);assert.equal(result.state,'ready');assert.deepEqual(result.data,bytes);assert.equal(result.mimeType,'audio/ogg');
  assert.equal(JSON.stringify(h.calls[0].slice(0,2)),JSON.stringify(['downloadMedia',{url:'document87654321?download',mediaFormat:0,isHtmlAllowed:false}]));assert.equal(typeof h.calls[0][2],'function');
  assert.deepEqual(Object.keys(result).sort(),['data','mimeType','state']);assert.equal(h.command('poll',anchor).state,'consumed');
});
test('TGZ未绑定owner、聊天、原生消息、唯一外层DOM、常规媒体类型均无按钮，不靠文字或任意URL',()=>{
  for(const change of [h=>h.global.auth.state='authorizationStateWaitPassword',h=>h.owner.isSelf=false,h=>h.global.currentUserId='80000001',h=>h.list.chatId='10002',h=>h.list.type='scheduled',h=>h.attributes.id='message-999',h=>h.attributes['data-message-id']='42.5',h=>h.message.chatId='10002',h=>h.message.isScheduled=true,h=>h.message.isEphemeral=true,h=>h.message.content.ttlSeconds=0,h=>h.media.size=25_000_001,h=>h.media.mediaType='video',h=>h.api.getMediaHash=()=> 'https://untrusted.test/file',h=>h.row.closest=()=>null,h=>h.root.querySelectorAll=()=>[h.row,h.row]]){
    const h=fixture();change(h);const result=h.command('scan');assert.equal(result.items.length,0);assert.equal(h.calls.length,0);
  }
});
test('TGZ失败/部分数据/不一致size或MIME不当完整音频，手动重试可恢复',async()=>{
  for(const value of [undefined,{dataBlob:new Blob([bytes],{type:'audio/ogg'}),mimeType:'audio/ogg',fullSize:6},{dataBlob:new Blob([bytes],{type:'text/html'}),mimeType:'text/html',fullSize:5},{dataBlob:'blob:https://web.telegram.org/no',mimeType:'audio/ogg',fullSize:5},{dataBlob:new Blob([bytes],{type:'audio/ogg'}),mimeType:'audio/ogg',fullSize:5,arrayBuffer:new ArrayBuffer(5)}]){
    const h=fixture();let failed=true;h.api.callApi=async()=>failed?value:{dataBlob:h.blob,mimeType:'audio/ogg',fullSize:5};const anchor=h.command('scan').items[0].anchor;h.command('start',anchor);assert.equal((await settle(h,anchor)).state,'unavailable');failed=false;h.command('start',anchor);assert.equal((await settle(h,anchor)).state,'ready');
  }
});
test('TGZ取消只调用自有progress回调；owner/list/同row原生对象/媒体/URL世代变化丢弃迟到字节',async()=>{
  for(const change of [h=>h.command('cancel',h.anchor),h=>h.global.currentUserId='80000001',h=>h.listTo({...h.list}),h=>h.messageTo({...h.message}),h=>h.message.content.voice={...h.media},h=>h.media.id='87654322',h=>h.location.href+='?changed',h=>h.row.isConnected=false,h=>h.command('disable')]){
    const h=fixture();let resolve;h.api.callApi=(...args)=>{h.calls.push(args);return new Promise(done=>{resolve=done;});};h.anchor=h.command('scan').items[0].anchor;h.command('start',h.anchor);await new Promise(setImmediate);change(h);resolve({dataBlob:h.blob,mimeType:'audio/ogg',fullSize:5});await new Promise(setImmediate);assert.equal(h.command('poll',h.anchor).state,'unavailable');
    const cancellations=h.calls.filter(call=>call[0]==='cancel');assert.equal(cancellations.length,1);assert.equal(cancellations[0][1],h.calls[0][2]);
  }
});
test('TGZ取消后立即重试，旧下载进度和迟到Blob不取消或覆盖新任务',async()=>{
  const h=fixture(),pending=[];
  h.api.callApi=(...args)=>{h.calls.push(args);return new Promise(resolve=>pending.push({args,resolve}));};
  const anchor=h.command('scan').items[0].anchor;
  h.command('start',anchor);await new Promise(setImmediate);
  h.command('cancel',anchor);
  h.command('start',anchor);await new Promise(setImmediate);
  assert.equal(pending.length,2);
  pending[0].args[2](0.5);
  assert.equal(h.command('poll',anchor).state,'pending');
  pending[0].resolve({dataBlob:h.blob,mimeType:'audio/ogg',fullSize:5});
  await new Promise(setImmediate);
  assert.equal(h.command('poll',anchor).state,'pending');
  pending[1].resolve({dataBlob:h.blob,mimeType:'audio/ogg',fullSize:5});
  const result=await settle(h,anchor);assert.equal(result.state,'ready');assert.deepEqual(result.data,bytes);
  const cancellations=h.calls.filter(call=>call[0]==='cancel');
  assert.equal(cancellations.length,1);assert.equal(cancellations[0][1],pending[0].args[2]);
  h.command('disable');
});
test('TGZ未知构建无import和无音频下载；固定部署元数据只含路径摘要大小',async()=>{
  const h=fixture();h.command('disable');const snapshot=h.command('scan');assert.equal(snapshot.items.length,0);await new Promise(setImmediate);assert.equal(h.command('scan').reason,'unsupported-native-build');assert.deepEqual(h.calls,[]);
  const builds=h.context.telegramVoiceDeployment();assert.equal(builds.length,2);const build=builds[0];assert.equal(build.entry.bytes,152869);assert.equal(build.module.bytes,278344);assert.equal(build.module.sha256,'f6afb8e6bcd531ea04a3efb1e7519261d18619203d350f0479304b0ef554348e');assert.deepEqual(Object.keys(build.entry).sort(),['bytes','path','sha256']);
  assert.equal(builds[1].entry.path,'/a/assets/index-4r5-hDP6.js');assert.equal(builds[1].module.bytes,300808);assert.equal(builds[1].module.sha256,'6a28af41d62d5ce6c718854ab06132b8ec41550b4d885df5f20e3522709e2234');
  assert.deepEqual(JSON.parse(JSON.stringify(builds[1].exports)),{getGlobal:'hh',getCurrentList:'zo',getMessage:'jo',getVoice:'Pr',getAudio:'vr',getMediaHash:'mr',callApi:'kd',cancelProgress:'jd',subscribe:'yh',unsubscribe:'bh'});
});

test('TGZ自动语音使用可信原生frontier/date/isOutgoing，历史晚挂与己方不自动下载',()=>{
  const h=fixture();let live=h.message;
  h.window[Symbol.for('flyme.telegram.context.v1')]={messages:(_platform,_peer,baseline)=>({state:'ready',frontier:baseline?42:null,messages:[{messageId:String(live.id),self:live.isOutgoing===true,timestamp:live.date}]})};
  let result=h.command('scan',undefined,true);assert.equal(result.automaticReady,true);assert.equal(result.items[0].isNew,false);assert.equal(h.command('start',result.items[0].anchor,true).state,'unavailable');
  function replace(id,self,date){live={...h.message,id,isOutgoing:self,date,content:{voice:{...h.media,id:String(87654000+id)}}};h.messageTo(live);h.attributes.id='message-'+id;h.attributes['data-message-id']=String(id);return h.command('scan',undefined,true);}
  result=replace(41,false,Math.floor(Date.now()/1000)-1000);assert.equal(result.items[0].isNew,false);
  result=replace(43,true,Math.floor(Date.now()/1000));assert.equal(result.items[0].isNew,false);
  result=replace(44,false,Math.floor(Date.now()/1000));assert.equal(result.items[0].isNew,true);assert.equal(result.items[0].self,false);assert.equal(h.calls.length,0,'scan never downloads audio');
  const identity=result.items[0].identity;assert.equal(h.command('scan',undefined,true).items[0].identity,identity);
  h.command('disable');delete h.window[Symbol.for('flyme.telegram.context.v1')];h.command('scan');h.window[Symbol.for('free.rebuild.voice.v1')].native={api:h.api};result=h.command('scan',undefined,true);assert.equal(result.automaticReady,false);assert.equal(result.items[0].isNew,false);
});

test('TGZ先挂高ID文字再挂低ID新语音仍自动识别，不把可见排序当作历史边界',()=>{
  const h=fixture(),now=Math.floor(Date.now()/1000);let metadata=[];
  h.window[Symbol.for('flyme.telegram.context.v1')]={messages:(_platform,_peer,baseline)=>({state:'ready',frontier:baseline?42:null,messages:metadata})};
  h.command('scan',undefined,true);metadata=[{messageId:'102',self:false,timestamp:now}];h.command('scan',undefined,true);
  h.messageTo({...h.message,id:101,isOutgoing:false,date:now,content:{voice:{...h.media,id:'87654101'}}});h.attributes.id='message-101';h.attributes['data-message-id']='101';metadata.push({messageId:'101',self:false,timestamp:now});
  const item=h.command('scan',undefined,true).items[0];assert.equal(item.isNew,true);assert.equal(h.window[SLOT].telegramFrontier,42);assert.equal(h.calls.length,0);
});
