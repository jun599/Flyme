'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{randomUUID}=require('node:crypto');
const source=fs.readFileSync(require.resolve('../src/caption-preload.cjs'),'utf8'),pageSource=source.slice(0,source.indexOf('(function startManualCaptionAdapter'));
const contextSource=fs.readFileSync(require.resolve('../src/telegram-context-preload.cjs'),'utf8'),contextPageSource=contextSource.slice(0,contextSource.indexOf('(function startTelegramContextAdapter'));
const plain=value=>JSON.parse(JSON.stringify(value));
function previewFixture(t,{platform='whatsapp',hd=false,captions=['公开附言'],outgoing=true,prohibitChinese=true,modulesMissing=false,inheritedModel=false,fakeTimers=false}={}){
  const listeners=new Map(),messages=[],calls=[],idle=[],promises=[],timers=new Map(),socketEvents=new Map(),runtime={error:null,result:{messageSendResult:'OK'},throwSync:false},owner={value:'16660000000@c.us'},socket={state:'CONNECTED',hasSynced:true,on(event,listener){socketEvents.set(event,listener);},off(event,listener){if(socketEvents.get(event)===listener)socketEvents.delete(event);}};let timerId=0;
  const root={isConnected:true,parentElement:null,children:[],querySelector(selector){return selector==='[data-flyme-caption-status]'?this.children.find(node=>node.dataset?.flymeCaptionStatus!==undefined):null;},append(node){this.children.push(node);node.parentElement=this;node.isConnected=true;}};
  const chat={id:{_serialized:'15550000000@lid'}};
  class Prep{constructor(file){this.mediaData={file};}sendToChat(input){calls.push({receiver:this,input,caption:input.options.caption,file:this.mediaData.file});if(runtime.throwSync)throw runtime.error;const result=runtime.error?Promise.reject(runtime.error):Promise.resolve(runtime.result);promises.push(result);return result;}}
  class AttachMedia{constructor(caption,index){this.caption=caption;this.originalAttachment={publicFile:index,type:index?'video/mp4':'image/png',size:350*1024*1024};this.mediaPrep=new Prep(this.originalAttachment);}sendToChat(input){return this.mediaPrep.sendToChat(input);}}
  if(inheritedModel){const sendToChat=AttachMedia.prototype.sendToChat;delete AttachMedia.prototype.sendToChat;Object.setPrototypeOf(AttachMedia.prototype,{sendToChat});}
  const models=captions.map((caption,index)=>new AttachMedia(caption,index)),collection={getModelsArray:()=>models};chat.attachMediaContents=collection;
  const hdModule={sendHdImagePair(input){return new Prep(input.source).sendToChat({chat:input.chat,options:{...input.options,pairedMediaType:'SD_IMAGE_PARENT'}});}};
  const props={theme:'ATTACH',chat,mediaCollection:collection,onSendMedia(){root.isConnected=false;button.isConnected=false;chat.attachMediaContents=null;idle.push(()=>models.map(model=>{const input={chat,options:{caption:model.caption,type:hd?'image':'video'}};return hd?hdModule.sendHdImagePair({...input,childPrep:model.mediaPrep,source:model.originalAttachment}):model.sendToChat(input);}));}};
  const button={tagName:'BUTTON',isConnected:true,parentElement:root,disabled:false,getAttribute(){return null;},querySelector(selector){return selector.includes('data-icon')?{}:null;},closest(selector){return selector.includes('button')?this:null;},getClientRects(){return[{}];},click(){dispatch('click',false,this);}};
  Object.defineProperty(button,'__reactFiber$preview',{value:{memoizedProps:props,return:null},configurable:true});
  const editor={tagName:'DIV',isContentEditable:true,isConnected:true,parentElement:root,closest(){return this;}};
  const enter={onEnter:(...args)=>props.onSendMedia(...args),enterIsNewLine:false};Object.defineProperty(editor,'__reactFiber$preview',{value:{memoizedProps:enter,return:{memoizedProps:props,return:null}},configurable:true});
  const document={querySelectorAll:()=>[button],createElement:()=>({dataset:{},attributes:{},setAttribute(key,value){this.attributes[key]=value;},getAttribute(key){return this.attributes[key];},textContent:'',isConnected:false})};
  const modules={WAWebAttachMediaModel:{AttachMedia},WAWebMediaPrep:Prep,WAWebSendHdImagePair:hdModule,WAWebCollections:{Chat:{get:()=>chat}},WAWebUserPrefsMeUser:{getMaybeMePnUser:()=>({_serialized:owner.value})},WAWebSocketModel:{Socket:socket},WAWebSendMsgResultAction:{SendMsgResult:{OK:'OK'}}};if(modulesMissing)delete modules.WAWebSendHdImagePair;
  const window={require:name=>{if(!modules[name])throw Error(name);return modules[name];},postMessage:value=>messages.push(value),addEventListener(event,fn){if(!listeners.has(event))listeners.set(event,[]);listeners.get(event).push(fn);},removeEventListener(event,fn){listeners.set(event,(listeners.get(event)||[]).filter(value=>value!==fn));}};
  const context=vm.createContext({window,document,location:{origin:'https://web.whatsapp.com'},crypto:{randomUUID},setTimeout:fakeTimers?(fn,ms)=>{const id=++timerId;timers.set(id,{fn,ms});return id;}:setTimeout,clearTimeout:fakeTimers?id=>timers.delete(id):clearTimeout,console});vm.runInContext(pageSource,context);
  let revision=1;const command=(action,extra={})=>context.reconcileManualCaptionsInMainWorld({action,platform,pageToken:'preview-test-page',configRevision:revision,conversationKey:platform+':'+chat.id._serialized,enabled:outgoing||prohibitChinese,outgoing,prohibitChinese,...extra});
  function dispatch(type,trusted,target,extra={}){const event={type,isTrusted:trusted,target,key:'',preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;},...extra};for(const listener of [...listeners.get(type)||[]]){listener(event);if(event.stopped)break;}if(!event.prevented&&type==='click')props.onSendMedia();return event;}
  command('configure');t.after(()=>command('disable'));
  return{command,dispatch,button,editor,enter,root,props,models,collection,chat,owner,socket,socketEvents,calls,messages,idle,hdModule,Prep,AttachMedia,context,window,listeners,modules,promises,runtime,timers,status:()=>root.children.at(-1)?.textContent||'',async flush(){const pending=idle.splice(0).flatMap(fn=>fn());await Promise.all(pending);return pending;},configure(extra={}){if(extra.nextRevision)revision++;return command('configure',extra);},expire(){const entries=[...timers.entries()].filter(([,timer])=>timer.ms===45000);assert.equal(entries.length,1);const [id,timer]=entries[0];timers.delete(id);timer.fn();}};
}
async function approvePreview(h,text='Approved caption'){
  let requests=0;
  for(let step=0;step<100;step++){
    const request=h.command('next');
    if(request.state==='pending'){requests++;h.command('resolve',{requestId:request.requestId,ok:true,text:typeof text==='function'?text(request.text):text});}
    await new Promise(setImmediate);
    if(h.idle.length)return requests;
    if(h.root.isConnected&&!h.window[Symbol.for('free.rebuild.caption.v1')].wa.active)return requests;
  }
  throw Error('Preview approval did not settle');
}
function nativePreviewCall(h,hd=false){const model=h.models[0],input={chat:h.chat,options:{caption:model.caption},childPrep:model.mediaPrep,source:model.originalAttachment},extra={publicExtra:true};return{model,input,extra,invoke:()=>hd?h.hdModule.sendHdImagePair(input,extra):model.sendToChat(input,extra)};}
function startPreviewAdapter(h,{faults=new Set()}={}){
  // Match startup: the isolated preload registers its capture listeners before
  // the asynchronous config IPC installs the main-world preview guard.
  h.command('disable');
  const ipcListeners=new Map(),requests=[],sent=[],intervals=new Map();let intervalId=0;
  h.window.top=h.window;h.window.postMessage=value=>{h.messages.push(value);queueMicrotask(()=>h.dispatch('message',false,h.window,{source:h.window,data:value}));};
  const electron={ipcRenderer:{on:(channel,listener)=>ipcListeners.set(channel,listener),send:(channel,payload)=>sent.push({channel,payload:plain(payload)}),invoke:(channel,payload)=>new Promise((resolve,reject)=>requests.push({channel,payload:plain(payload),resolve,reject}))},contextBridge:{executeInMainWorld:({func,args})=>{if(faults.has(args[0].action))throw Error('Private native caption exception');return Reflect.apply(func,undefined,args);}}};
  Object.assign(h.context,{process:{isMainFrame:true},queueMicrotask,require:name=>{assert.equal(name,'electron');return electron;},setInterval:listener=>{const id=++intervalId;intervals.set(id,listener);return id;},clearInterval:id=>intervals.delete(id)});
  vm.runInContext(source.slice(source.indexOf('(function startManualCaptionAdapter')),h.context);
  const state=h.window[Symbol.for('free.rebuild.caption.v1')],config={platform:state.platform,pageToken:'preview-test-page',configRevision:1,conversationKey:state.platform+':'+h.chat.id._serialized,translation:{outgoing:true,prohibitChinese:true},settings:{readOnlyInspection:false}};
  ipcListeners.get('free:chat:config')({},config);return{requests,sent,intervals,config,ipcListeners,faults};
}

test('附言初始化执行异常只报告一次，正常恢复只清对应阶段且不上传异常正文',t=>{
  const h=previewFixture(t),adapter=startPreviewAdapter(h,{faults:new Set(['configure'])});
  const states=()=>adapter.sent.filter(item=>item.channel==='free:chat:caption-adapter-state');
  for(let index=0;index<3;index++)for(const configure of adapter.intervals.values())configure();
  assert.equal(states().length,1);assert.equal(states()[0].payload.phase,'configure');assert.equal(states()[0].payload.state,'failed');
  adapter.faults.clear();for(const configure of adapter.intervals.values())configure();
  assert.equal(states().length,2);assert.equal(states()[1].payload.state,'ready');assert.equal(adapter.requests.length,0);
  assert.doesNotMatch(JSON.stringify(adapter.sent),/Private native/);h.dispatch('pagehide',false,h.window);
});

test('附言读取或批准抛错立即结束未提交事务，保留媒体与附言，显式重试可恢复',async t=>{
  for(const phase of ['next','resolve'])await t.test(phase,async t=>{
    const h=previewFixture(t),adapter=startPreviewAdapter(h);adapter.faults.add(phase);
    h.dispatch('click',true,h.button);await new Promise(setImmediate);
    if(phase==='resolve'){assert.equal(adapter.requests.length,1);adapter.requests[0].resolve({text:'Public translated caption'});await new Promise(setImmediate);}
    const state=h.window[Symbol.for('free.rebuild.caption.v1')];
    assert.equal(state.pending.size,0);assert.equal(!!state.wa.active,false);assert.equal(h.calls.length,0);assert.equal(h.idle.length,0);assert.equal(h.root.isConnected,true);assert.equal(h.models[0].caption,'公开附言');assert.match(h.status(),/接入执行异常/);
    const failures=adapter.sent.filter(item=>item.channel==='free:chat:caption-adapter-state'&&item.payload.state==='failed');assert.deepEqual(failures.map(item=>item.payload.phase),[phase]);
    assert.equal(adapter.sent.filter(item=>item.channel==='free:chat:blocked-send'&&item.payload.code==='caption-prepare-failed').length,0,'cleanup must not replace the specific host phase error with a generic failure');
    adapter.faults.clear();const previous=adapter.requests.length;h.dispatch('click',true,h.button);await new Promise(setImmediate);assert.equal(adapter.requests.length,previous+1);
    adapter.requests.at(-1).resolve({text:'Public translated caption'});await new Promise(setImmediate);await h.flush();assert.equal(h.calls.length,1);assert.equal(h.calls[0].caption,'Public translated caption');
    assert.ok(adapter.sent.some(item=>item.channel==='free:chat:caption-adapter-state'&&item.payload.phase===phase&&item.payload.state==='ready'));
    h.dispatch('pagehide',false,h.window);
  });
});

test('WA附言清理自身失败保留详细提示，恢复后下一次用户手势才清理并重新准备',async t=>{
  const h=previewFixture(t),adapter=startPreviewAdapter(h,{faults:new Set(['next','invalidate'])});
  h.dispatch('click',true,h.button);await new Promise(setImmediate);assert.equal(adapter.requests.length,0);assert.equal(h.calls.length,0);
  assert.equal(h.window[Symbol.for('free.rebuild.caption.v1')].pending.size,1);
  assert.deepEqual(adapter.sent.filter(item=>item.channel==='free:chat:caption-adapter-state'&&item.payload.state==='failed').map(item=>item.payload.phase),['next','invalidate']);
  adapter.faults.clear();for(const configure of adapter.intervals.values())configure();assert.equal(adapter.requests.length,0);assert.equal(h.calls.length,0);
  h.dispatch('click',true,h.button);await new Promise(setImmediate);assert.equal(adapter.requests.length,1);adapter.requests[0].resolve({text:'Public retried caption'});await new Promise(setImmediate);await h.flush();assert.equal(h.calls.length,1);assert.equal(h.calls[0].caption,'Public retried caption');
  h.dispatch('pagehide',false,h.window);
});

test('生产callback群频道停用附言翻译：双WA普通与HD原样发送，禁中文独立且零API',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const hd of [false,true])for(const kind of ['group','channel'])for(const outgoing of [false,true])for(const prohibitChinese of [false,true])await t.test(`${platform}/${hd}/${kind}/${outgoing}/${prohibitChinese}`,async t=>{
    const h=previewFixture(t,{platform,hd}),adapter=startPreviewAdapter(h),peer=kind==='group'?'123-456@g.us':'77777@newsletter';h.chat.id._serialized=peer;
    const config={...adapter.config,configRevision:2,conversationKey:platform+':'+peer,conversationType:kind,accountGroupTranslation:false,translation:{outgoing,group:true,prohibitChinese}};
    adapter.ipcListeners.get('free:chat:config')({},config);
    const event=h.dispatch('click',true,h.button);await new Promise(setImmediate);
    if(prohibitChinese){assert.equal(event.prevented,true);assert.equal(h.calls.length,0);assert.equal(h.root.isConnected,true);assert.match(h.status(),/汉字/);}
    else{assert.equal(event.prevented,undefined);const native=await h.flush();assert.equal(native[0],h.promises[0]);assert.equal(h.calls.length,1);assert.equal(h.calls[0].caption,'公开附言');assert.equal(h.calls[0].file,h.models[0].originalAttachment);assert.equal(h.calls[0].input.chat,h.chat);}
    assert.equal(adapter.requests.length,0);h.dispatch('pagehide',false,h.window);
  });
});

test('预览前置：翻译未完成不关闭原生预览，HD父图仅同步应用批准附言',async t=>{
  const h=previewFixture(t,{hd:true}),event=h.dispatch('click',true,h.button);assert.equal(event.prevented,true);assert.equal(h.root.isConnected,true);assert.equal(h.calls.length,0);
  const request=h.command('next');assert.equal(request.state,'pending');h.command('resolve',{requestId:request.requestId,ok:true,text:'Public HD caption'});await new Promise(setImmediate);
  assert.equal(h.root.isConnected,false);await h.flush();assert.equal(h.calls.length,1);assert.equal(h.calls[0].caption,'Public HD caption');assert.equal(h.calls[0].file,h.models[0].originalAttachment);assert.equal(h.models[0].caption,'公开附言');
});

test('预览前置：翻译拒绝保留预览、原附件与附言并显示错误，不发文字',async t=>{
  const h=previewFixture(t);h.dispatch('click',true,h.button);const request=h.command('next');assert.equal(request.state,'pending');h.command('resolve',{requestId:request.requestId,ok:false,error:'Public provider 429'});await new Promise(setImmediate);
  assert.equal(h.root.isConnected,true);assert.equal(h.chat.attachMediaContents,h.collection);assert.equal(h.models[0].caption,'公开附言');assert.equal(h.calls.length,0);assert.match(h.status(),/未发送|保留/);assert.ok(h.messages.some(message=>message.type==='free-rebuild-caption-failed-v1'));
});

test('预览前置：双WA、普通/HD及多图视频保留文件身份，无新增格式大小或50项门槛，同文仅请求一次',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const hd of [false,true])await t.test(`${platform}/${hd}`,async t=>{
    const h=previewFixture(t,{platform,hd,captions:Array.from({length:51},()=> '同批公开附言')});h.dispatch('click',true,h.button);assert.equal(await approvePreview(h,'Public batch caption'),1);await h.flush();
    assert.equal(h.calls.length,51);for(let index=0;index<h.calls.length;index++){assert.equal(h.calls[index].file,h.models[index].originalAttachment);assert.equal(h.calls[index].caption,'Public batch caption');assert.equal(h.models[index].caption,'同批公开附言');}
  });
});

test('预览前置：不同附言逐项验证，后项失败不能先发前项',async t=>{
  const h=previewFixture(t,{captions:['公开一','公开二']});h.dispatch('click',true,h.button);const first=h.command('next');h.command('resolve',{requestId:first.requestId,ok:true,text:'First approved'});await new Promise(setImmediate);const second=h.command('next');assert.equal(second.text,'公开二');assert.equal(h.calls.length,0);assert.equal(h.root.isConnected,true);
  h.command('resolve',{requestId:second.requestId,ok:false,error:'Public second failure'});await new Promise(setImmediate);assert.equal(h.calls.length,0);assert.equal(h.root.isConnected,true);assert.deepEqual(h.models.map(model=>model.caption),['公开一','公开二']);
});

test('预览前置：包装onEnter和重复Enter均由媒体事务处理，IME与换行不触发发送',async t=>{
  const h=previewFixture(t);assert.notEqual(h.enter.onEnter,h.props.onSendMedia);
  for(const extra of [{isComposing:true},{keyCode:229},{shiftKey:true}]){const event=h.dispatch('keydown',true,h.editor,{key:'Enter',...extra});assert.equal(event.prevented,undefined);assert.equal(h.command('next').state,'idle');}
  assert.equal(h.dispatch('keydown',true,h.editor,{key:'Enter'}).prevented,true);assert.equal(h.dispatch('keydown',true,h.editor,{key:'Enter',repeat:true}).prevented,true);assert.equal(h.root.isConnected,true);assert.equal(await approvePreview(h),1);await h.flush();assert.equal(h.calls.length,1);
});

test('预览前置：原生Enter换行配置使用修饰Enter发送，按钮Enter/空格也门控',async t=>{
  for(const mode of ['modified-enter','button-enter','button-space'])await t.test(mode,async t=>{
    const h=previewFixture(t);h.enter.enterIsNewLine=true;const event=h.dispatch('keydown',true,mode==='modified-enter'?h.editor:h.button,{key:mode==='button-space'?' ':'Enter',ctrlKey:mode==='modified-enter'});assert.equal(event.prevented,true);assert.equal(h.root.isConnected,true);await approvePreview(h);await h.flush();assert.equal(h.calls.length,1);
  });
});

test('预览前置：无旧图标的媒体编辑器Enter使用当前原生回调，原事件与附件完整保留',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const hd of [false,true])await t.test(platform+'/'+hd,async t=>{
    const h=previewFixture(t,{platform,hd});h.button.querySelector=()=>null;
    h.context.document.querySelectorAll=()=>{throw Error('Enter must not scan buttons');};
    const event=h.dispatch('keydown',true,h.editor,{key:'Enter'});
    assert.equal(event.prevented,true);assert.equal(h.root.isConnected,true);
    const request=h.command('next');assert.equal(request.state,'pending');
    let observed;
    const current={...h.enter,onEnter(value){observed=value;h.props.onSendMedia();}};
    Object.getOwnPropertyDescriptor(h.editor,'__reactFiber$preview').value.memoizedProps=current;
    h.command('resolve',{requestId:request.requestId,ok:true,text:'Public keyboard caption'});
    await new Promise(setImmediate);await h.flush();
    assert.equal(observed,event);assert.equal(h.calls.length,1);
    assert.equal(h.calls[0].caption,'Public keyboard caption');
    assert.equal(h.calls[0].file,h.models[0].originalAttachment);
    assert.equal(h.models[0].caption,'公开附言');
  });
});

test('预览前置：无旧图标Enter服务失败保留预览，编辑器脱离或原生Flow变化不提交',async t=>{
  const changes={
    disconnected:h=>{h.editor.isConnected=false;},
    callback:h=>{h.enter.onEnter=undefined;},
    newline:h=>{h.enter.enterIsNewLine=true;},
    flow:h=>{Object.getOwnPropertyDescriptor(h.editor,'__reactFiber$preview').value.return.memoizedProps={...h.props,mediaCollection:{getModelsArray:()=>h.models}};},
    owner:h=>{h.owner.value='17770000000@c.us';},
    caption:h=>{h.models[0].caption='用户新附言';},
    service:()=>{}
  };
  for(const [name,change]of Object.entries(changes))await t.test(name,async t=>{
    const h=previewFixture(t);h.button.querySelector=()=>null;
    h.dispatch('keydown',true,h.editor,{key:'Enter'});
    const request=h.command('next');assert.equal(request.state,'pending');change(h);
    h.command('resolve',{requestId:request.requestId,ok:name!=='service',text:'Public caption',error:'Public provider unavailable'});
    await new Promise(setImmediate);await h.flush();
    assert.equal(h.calls.length,0);assert.equal(h.root.isConnected,true);
    assert.equal(h.chat.attachMediaContents,h.collection);assert.match(h.status(),/未发送/);
  });
});

test('预览前置：首次模块未载入明确保留，稍后configure恢复，不遗留首调ready闭包',async t=>{
  const h=previewFixture(t,{modulesMissing:true});h.dispatch('click',true,h.button);await new Promise(setImmediate);assert.equal(h.root.isConnected,true);assert.equal(h.calls.length,0);assert.match(h.status(),/未就绪/);
  h.modules.WAWebSendHdImagePair=h.hdModule;assert.equal(h.configure().state,'ready');h.dispatch('click',true,h.button);await approvePreview(h);await h.flush();assert.equal(h.calls.length,1);
});

test('预览前置：继承原生方法换代后先恢复旧hook再重装，不二次consume批准',async t=>{
  const h=previewFixture(t,{inheritedModel:true});Object.getPrototypeOf(h.AttachMedia.prototype).sendToChat=function(input){return this.mediaPrep.sendToChat(input);};assert.equal(h.configure().state,'ready');h.dispatch('click',true,h.button);await approvePreview(h);await h.flush();assert.equal(h.calls.length,1);assert.equal(h.calls[0].caption,'Approved caption');
});

test('预览前置：同聊天同附件的正常React重渲染不因onSendMedia新引用丢弃在途翻译',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])await t.test(platform,async t=>{
    const h=previewFixture(t,{platform});h.dispatch('click',true,h.button);const request=h.command('next');assert.equal(request.state,'pending');
    const original=h.props.onSendMedia,next={...h.props,onSendMedia(...args){return Reflect.apply(original,h.props,args);}};
    Object.getOwnPropertyDescriptor(h.button,'__reactFiber$preview').value.memoizedProps=next;
    assert.notEqual(next.onSendMedia,h.props.onSendMedia);
    assert.equal(h.command('resolve',{requestId:request.requestId,ok:true,text:'Approved after native rerender'}).state,'approved');await new Promise(setImmediate);await h.flush();
    assert.equal(h.calls.length,1);assert.equal(h.calls[0].caption,'Approved after native rerender');assert.equal(h.messages.some(message=>message.type==='free-rebuild-caption-failed-v1'),false);
  });
});

test('预览前置：内层ATTACH编辑器props无chat时继续定位外层同批原生Flow',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])await t.test(platform,async t=>{
    const h=previewFixture(t,{platform}),fiber=Object.getOwnPropertyDescriptor(h.button,'__reactFiber$preview').value;
    fiber.memoizedProps={theme:'ATTACH',mediaCollection:h.collection,onSendMedia:h.props.onSendMedia};fiber.return={memoizedProps:h.props,return:null};
    h.dispatch('click',true,h.button);assert.equal(await approvePreview(h),1);await h.flush();assert.equal(h.calls.length,1);assert.equal(h.calls[0].caption,'Approved caption');assert.equal(h.messages.some(message=>message.type==='free-rebuild-caption-failed-v1'),false);
  });
});

test('预览前置：在途重复发送沿用attempt，下一次无附言手势单独标记且晚失败保留旧ID',async t=>{
  const h=previewFixture(t);h.dispatch('click',true,h.button);const first=h.messages.find(message=>message.type==='free-rebuild-caption-attempt-v1');
  h.dispatch('click',true,h.button);assert.equal(h.messages.filter(message=>message.type==='free-rebuild-caption-attempt-v1').length,1);await approvePreview(h);
  const oldModel=h.models[0],oldCaption=oldModel.caption;h.idle.length=0;
  h.models[0]=new h.AttachMedia('',100);h.root.isConnected=true;h.button.isConnected=true;h.chat.attachMediaContents=h.collection;h.dispatch('click',true,h.button);
  const attempts=h.messages.filter(message=>message.type==='free-rebuild-caption-attempt-v1');assert.equal(attempts.length,2);assert.notEqual(attempts[1].attemptId,first.attemptId);
  h.runtime.error=new Error('Public earlier native failure');await assert.rejects(oldModel.sendToChat({chat:h.chat,options:{caption:oldCaption}}),error=>error===h.runtime.error);await new Promise(setImmediate);
  const failure=h.messages.find(message=>message.type==='free-rebuild-caption-failed-v1');assert.equal(failure.attemptId,first.attemptId);assert.notEqual(failure.attemptId,attempts[1].attemptId);assert.equal(failure.conversationId,h.chat.id._serialized);
  h.runtime.error=null;await h.flush();assert.equal(h.calls.length,2);assert.equal(h.calls[1].caption,'');
});

test('预览前置：等价配置不取消，revision、对象、owner、连接、模型或批变化均保留原预览并取消旧请求',async t=>{
  const changes={revision:h=>h.configure({nextRevision:true}),peer:h=>h.configure({conversationKey:'whatsapp:19990000000@lid'}),owner:h=>{h.owner.value='17770000000@c.us';},socket:h=>{h.socket.state='UNPAIRED';h.socketEvents.get('change:state')();h.socket.state='CONNECTED';h.socketEvents.get('change:state')();},caption:h=>{h.models[0].caption='用户新附言';},prep:h=>{h.models[0].mediaPrep=new h.Prep({publicNewFile:true});},attachment:h=>{h.models[0].originalAttachment={publicNewFile:true};},data:h=>{h.models[0].mediaPrep.mediaData={changed:true};},collection:h=>{h.chat.attachMediaContents={getModelsArray:()=>h.models};},replace:h=>{h.models[0]=new h.AttachMedia('替换内容',99);},remove:h=>h.models.pop(),append:h=>h.models.push(new h.AttachMedia('新内容',99)),method:h=>{h.AttachMedia.prototype.sendToChat=()=>Promise.resolve({messageSendResult:'OK'});}};
  for(const [name,change]of Object.entries(changes))await t.test(name,async t=>{
    const h=previewFixture(t);h.dispatch('click',true,h.button);const request=h.command('next');assert.equal(request.state,'pending');change(h);h.command('invalidate',{onlyIfChanged:true});h.command('resolve',{requestId:request.requestId,ok:true,text:'Obsolete translation'});await new Promise(setImmediate);
    assert.equal(h.calls.length,0);assert.equal(h.root.isConnected,true);assert.equal(h.idle.length,0);assert.equal(h.window[Symbol.for('free.rebuild.caption.v1')].pending.size,0);assert.match(h.status(),/未发送/);
  });
  const h=previewFixture(t);h.dispatch('click',true,h.button);h.configure();assert.equal(h.command('invalidate',{onlyIfChanged:true}).state,'idle');assert.equal(await approvePreview(h),1);await h.flush();assert.equal(h.calls.length,1);
});

test('预览前置：禁止中文独立于翻译，英文/空附言不请求；关闭两项完全保留原生路径',async t=>{
  for(const hd of [false,true]){
    const h=previewFixture(t,{hd,outgoing:false});h.dispatch('click',true,h.button);await new Promise(setImmediate);assert.equal(h.root.isConnected,true);assert.equal(h.calls.length,0);assert.equal(h.command('next').state,'idle');assert.match(h.status(),/汉字/);
    for(const caption of ['Public caption','',undefined]){const safe=previewFixture(t,{hd,outgoing:false,captions:[caption]});assert.equal(safe.dispatch('click',true,safe.button).prevented,undefined);await safe.flush();assert.equal(safe.calls.length,1);assert.equal(safe.messages.length,1);assert.equal(safe.messages[0].type,'free-rebuild-caption-attempt-v1');assert.equal(safe.messages[0].conversationId,safe.chat.id._serialized);assert.match(safe.messages[0].attemptId,/^[\w-]{8,100}$/);}
    const disabled=previewFixture(t,{hd,outgoing:false,prohibitChinese:false});disabled.dispatch('click',true,disabled.button);await disabled.flush();assert.equal(disabled.calls.length,1);assert.equal(disabled.calls[0].caption,'公开附言');
  }
});

test('预览前置：批准译文仍含中文不交原生，超长/非字符串附言不关闭预览',async t=>{
  for(const caption of ['公开附言','x'.repeat(12001),{invalid:true}])await t.test(typeof caption==='string'?caption.length:typeof caption,async t=>{
    const h=previewFixture(t,{captions:[caption]});h.dispatch('click',true,h.button);const request=h.command('next');if(request.state==='pending')h.command('resolve',{requestId:request.requestId,ok:true,text:'仍是中文'});await new Promise(setImmediate);assert.equal(h.root.isConnected,true);assert.equal(h.calls.length,0);assert.match(h.status(),/未发送/);
  });
});

test('双WA原生入口：没有预览票据仍翻译同一次model/HD操作，在途去重并保留媒体/参数',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const hd of [false,true])await t.test(platform+'/'+hd,async t=>{
    const h=previewFixture(t,{platform,hd}),model=h.models[0],input={chat:h.chat,options:{caption:model.caption},childPrep:model.mediaPrep,source:model.originalAttachment},extra={publicExtra:true};
    const invoke=()=>hd?h.hdModule.sendHdImagePair(input,extra):model.sendToChat(input,extra),operation=invoke();assert.equal(invoke(),operation);const request=h.command('next');assert.equal(request.state,'pending');assert.equal(h.command('next').state,'idle');assert.equal(h.calls.length,0);h.command('resolve',{requestId:request.requestId,ok:true,text:'Approved native caption'});await operation;assert.equal(h.calls.length,1);assert.equal(h.calls[0].caption,'Approved native caption');assert.equal(h.calls[0].file,model.originalAttachment);assert.equal(h.messages.some(message=>message.type==='free-rebuild-caption-failed-v1'),false);
    const forward={...input,options:{caption:'原生转发中文',forwardedFromWeb:true}},forwardOperation=hd?h.hdModule.sendHdImagePair(forward,extra):model.sendToChat(forward,extra);assert.equal(forwardOperation,h.promises.at(-1));await forwardOperation;assert.equal(h.calls.at(-1).caption,'原生转发中文');
    assert.equal(Object.hasOwn(h.Prep.prototype.sendToChat,Symbol.for('free.rebuild.caption.original.v1')),false);const original=h.Prep.prototype.sendToChat,prep=new h.Prep({publicUnrelated:true}),raw={chat:{id:'19990000000@g.us'},options:{caption:'共享调用中文'}};const direct=prep.sendToChat(raw,extra);assert.equal(direct,h.promises.at(-1));await direct;assert.equal(h.Prep.prototype.sendToChat,original);assert.equal(h.calls.at(-1).input,raw);
  });
});

test('双WA原生入口：翻译关时中文仍拒绝，空附言/安全英文保持原Promise且不读owner',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const hd of [false,true])await t.test(platform+'/'+hd,async t=>{
    const h=previewFixture(t,{platform,hd,outgoing:false}),call=nativePreviewCall(h,hd);await assert.rejects(call.invoke(),/汉字/);assert.equal(h.calls.length,0);assert.equal(h.command('next').state,'idle');assert.equal(h.messages.find(message=>message.type==='free-rebuild-caption-failed-v1').reason,'chinese-prohibited');
    h.owner.value='';for(const caption of ['',undefined,'Public caption']){h.models[0].caption=caption;const safe=nativePreviewCall(h,hd),operation=safe.invoke();assert.equal(operation,h.promises.at(-1));await operation;assert.equal(h.calls.at(-1).caption,caption);}assert.equal(h.command('next').state,'idle');
  });
});

test('双WA原生入口：真实身份/附言/config变化明确分类且不调用原方法，恢复后同model可重试',async t=>{
  const changes={
    'account-changed':h=>{const value=h.owner.value;h.owner.value='17770000000@c.us';return()=>h.owner.value=value;},
    'target-changed':h=>{const value=h.chat.id._serialized;h.chat.id._serialized='19990000000@lid';return()=>h.chat.id._serialized=value;},
    'session-changed':h=>{h.socket.state='UNPAIRED';h.socketEvents.get('change:state')();return()=>{h.socket.state='CONNECTED';h.socketEvents.get('change:state')();};},
    'media-changed':h=>{const value=h.models[0].originalAttachment;h.models[0].originalAttachment={changedPublicAttachment:true};return()=>h.models[0].originalAttachment=value;},
    'caption-changed':h=>{const value=h.models[0].caption;h.models[0].caption='更改后的公开附言';return()=>h.models[0].caption=value;},
    'native-entry-changed':h=>{const value=h.AttachMedia.prototype.sendToChat;h.AttachMedia.prototype.sendToChat=function(input){return this.mediaPrep.sendToChat(input);};return()=>h.AttachMedia.prototype.sendToChat=value;},
    'config-changed':h=>{h.configure({nextRevision:true});return()=>h.configure();}
  };
  for(const [reason,change]of Object.entries(changes))await t.test(reason,async t=>{
    const h=previewFixture(t),call=nativePreviewCall(h),operation=call.invoke();const request=h.command('next');assert.equal(request.state,'pending');const restore=change(h);h.command('resolve',{requestId:request.requestId,ok:true,text:'Obsolete public translation'});await assert.rejects(operation);assert.equal(h.calls.length,0);assert.equal(h.messages.find(message=>message.type==='free-rebuild-caption-failed-v1').reason,reason);restore();const retry=call.invoke(),next=h.command('next');assert.equal(next.state,'pending');h.command('resolve',{requestId:next.requestId,ok:true,text:'Restored public caption'});await retry;assert.equal(h.calls.length,1);
  });
});

test('双WA原生入口：原站已关预览后服务失败不发原文/正文、不重试，同批多图共享attempt和翻译',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const hd of [false,true])await t.test(platform+'/'+hd,async t=>{
    const h=previewFixture(t,{platform,hd,captions:['公开同批','公开同批']});h.props.onSendMedia();const operation=h.flush();assert.equal(h.root.isConnected,false);const request=h.command('next');assert.equal(request.state,'pending');assert.equal(h.command('next').state,'idle');h.command('resolve',{requestId:request.requestId,ok:false,error:'Public provider unavailable'});await assert.rejects(operation);await new Promise(setImmediate);assert.equal(h.calls.length,0);assert.equal(h.command('next').state,'idle');const attempts=h.messages.filter(message=>message.type==='free-rebuild-caption-attempt-v1'),failures=h.messages.filter(message=>message.type==='free-rebuild-caption-failed-v1');assert.equal(attempts.length,1);assert.equal(failures.length,2);assert.ok(failures.every(message=>message.attemptId===attempts[0].attemptId&&message.reason==='translation-failed'));assert.ok(h.messages.every(message=>!JSON.stringify(message).includes('公开同批')&&!JSON.stringify(message).includes('Public provider unavailable')));
  });
});

test('双WA原生入口：取消在途翻译后不提交，原生已结算同model没有永久消费标记',async t=>{
  const h=previewFixture(t),call=nativePreviewCall(h);const cancelled=call.invoke();assert.equal(h.command('next').state,'pending');h.command('invalidate');await assert.rejects(cancelled);assert.equal(h.calls.length,0);assert.equal(h.messages.find(message=>message.type==='free-rebuild-caption-failed-v1').reason,'config-changed');
  for(const text of ['First native caption','Second native caption']){const operation=call.invoke(),request=h.command('next');assert.equal(request.state,'pending');h.command('resolve',{requestId:request.requestId,ok:true,text});await operation;}assert.equal(h.calls.length,2);assert.equal(h.calls[1].caption,'Second native caption');assert.equal(h.window[Symbol.for('free.rebuild.caption.v1')].wa.pendingHandoffs,0);
});

test('预览前置：已重放的captured批跨UI/配置/disable继续，保留原Promise并在结算后释放hooks',async t=>{
  for(const hd of [false,true])await t.test(hd,async t=>{
    const h=previewFixture(t,{hd});h.dispatch('click',true,h.button);await approvePreview(h,'Approved captured batch');const state=h.window[Symbol.for('free.rebuild.caption.v1')];assert.equal(state.wa.batches.size,1);h.configure({nextRevision:true,conversationKey:'whatsapp:19990000000@lid'});h.command('disable');assert.equal(state.hooks.length,2);const promises=await h.flush();assert.equal(promises[0],h.promises[0]);assert.equal(h.calls.length,1);assert.equal(h.calls[0].caption,'Approved captured batch');assert.equal(state.wa.batches.size,0);assert.equal(state.hooks.length,0);assert.equal(h.socketEvents.size,0);
  });
});

test('预览前置：批准后实际owner/附件变化仍拒绝且给有限未提交信号，原生异常/非OK给未明信号不补发',async t=>{
  for(const change of ['owner','attachment','async-error','sync-error','non-ok'])await t.test(change,async t=>{
    const h=previewFixture(t);h.dispatch('click',true,h.button);await approvePreview(h);if(change==='owner')h.owner.value='17770000000@c.us';else if(change==='attachment')h.models[0].originalAttachment={replaced:true};else if(change==='non-ok')h.runtime.result={messageSendResult:'ERROR_UNKNOWN'};else{h.runtime.error=new Error('Public native media failure');h.runtime.throwSync=change==='sync-error';}
    if(change==='non-ok')await h.flush();else await assert.rejects(h.flush(),change==='owner'||change==='attachment'?/已变化/:error=>error===h.runtime.error);await new Promise(setImmediate);
    assert.equal(h.calls.length,change==='owner'||change==='attachment'?0:1);const codes=h.messages.filter(message=>message.type==='free-rebuild-caption-failed-v1').map(message=>message.code);assert.ok(codes.includes(change==='owner'||change==='attachment'?'caption-native-not-submitted':'caption-native-uncertain'));assert.equal(h.idle.length,0);assert.ok(h.messages.every(message=>!JSON.stringify(message).includes('公开附言')&&!JSON.stringify(message).includes('Public native media failure')));
  });
});

test('预览前置：已交意图未进入native时有界释放强批引用，迟到原生仍按批准附言只提交一次',async t=>{
  const h=previewFixture(t,{fakeTimers:true});h.dispatch('click',true,h.button);await approvePreview(h,'Approved late caption');const state=h.window[Symbol.for('free.rebuild.caption.v1')];assert.equal(h.idle.length,1);assert.equal(h.calls.length,0);h.command('disable');h.expire();
  assert.equal(state.wa.batches.size,0);assert.equal(state.hooks.length,2);assert.equal(state.wa.pendingHandoffs,1);assert.ok(h.messages.some(message=>message.code==='caption-native-uncertain'));assert.equal(h.calls.length,0);assert.equal(h.timers.size,0);
  const input={chat:h.chat,options:{caption:h.models[0].caption}},late=h.models[0].sendToChat(input);await assert.rejects(h.models[0].sendToChat(input),/已交|已变化/);assert.equal(late,h.promises[0]);await late;await new Promise(setImmediate);
  assert.equal(h.calls.length,1);assert.equal(h.calls[0].caption,'Approved late caption');assert.equal(state.wa.pendingHandoffs,0);assert.equal(state.hooks.length,0);assert.equal(h.socketEvents.size,0);
});

test('预览前置：未观察native的薄hook只保留至page dispose，不持轮询/强批或Socket监听',async t=>{
  const h=previewFixture(t,{fakeTimers:true});h.dispatch('click',true,h.button);await approvePreview(h);h.command('disable');h.expire();const state=h.window[Symbol.for('free.rebuild.caption.v1')];assert.equal(state.wa.batches.size,0);h.command('dispose');
  assert.equal(state.hooks.length,0);assert.equal(state.socketBindings.length,0);assert.equal(h.socketEvents.size,0);assert.equal(h.timers.size,0);assert.equal(state.wa.pendingHandoffs,0);assert.equal(h.calls.length,0);
});

test('预览前置：生产startup保留具体翻译错误但页面消息/IPC仅有限code，等价config不丢响应',async t=>{
  const h=previewFixture(t),adapter=startPreviewAdapter(h);h.dispatch('click',true,h.button);await new Promise(setImmediate);assert.equal(adapter.requests.length,1);assert.equal(h.root.isConnected,true);
  adapter.ipcListeners.get('free:chat:config')({},plain(adapter.config));adapter.requests[0].reject(new Error("Error invoking remote method 'free:chat:caption': Error: Public provider 429 detail"));await new Promise(setImmediate);
  assert.equal(h.root.isConnected,true);assert.equal(h.calls.length,0);assert.match(h.status(),/Public provider 429 detail/);assert.ok(adapter.sent.some(value=>value.channel==='free:chat:blocked-send'&&value.payload.code==='caption-prepare-failed'));
  assert.doesNotMatch(h.status(),/Error invoking remote method|free:chat:caption|Error:/);assert.equal((h.status().match(/原附件和附言已保留/g)||[]).length,1);const notice=h.root.children.at(-1),style=notice.getAttribute('style');assert.match(style,/position:fixed/);assert.match(style,/pointer-events:none/);assert.match(style,/max-width:/);
  assert.ok(h.messages.every(value=>!JSON.stringify(value).includes('公开附言')&&!JSON.stringify(value).includes('Public provider 429 detail')));h.dispatch('pagehide',false,h.window);assert.equal(adapter.intervals.size,0);
});

test('预览前置：生产startup原生晚失败保留原attempt和peer，不能冒归因到切换后的聊天',async t=>{
  for(const observed of [true,false])await t.test(observed,async t=>{
    const h=previewFixture(t),adapter=startPreviewAdapter(h);h.dispatch('click',true,h.button);await new Promise(setImmediate);adapter.requests[0].resolve({text:'Approved caption'});await new Promise(setImmediate);assert.equal(h.root.isConnected,false);
    const current={...adapter.config,configRevision:2,conversationKey:'whatsapp:19990000000@lid',translation:{outgoing:false,prohibitChinese:true}};adapter.ipcListeners.get('free:chat:config')({},current);
    const attempt=adapter.sent.find(value=>value.channel==='free:chat:caption-attempt');assert.ok(attempt);assert.equal(attempt.payload.conversationId,h.chat.id._serialized);
    if(observed){h.runtime.error=new Error('Public native failed');await assert.rejects(h.flush(),error=>error===h.runtime.error);await new Promise(setImmediate);const error=adapter.sent.find(value=>value.channel==='free:chat:blocked-send'&&value.payload.code==='caption-native-uncertain');assert.equal(error.payload.conversationKey,adapter.config.conversationKey);assert.equal(error.payload.conversationId,h.chat.id._serialized);assert.equal(error.payload.attemptId,attempt.payload.attemptId);assert.notEqual(error.payload.conversationKey,current.conversationKey);}
    const state=h.window[Symbol.for('free.rebuild.caption.v1')];h.dispatch('pagehide',false,h.window);assert.equal(state.hooks.length,0);assert.equal(state.wa.pendingHandoffs,0);assert.equal(state.wa.batches.size,0);assert.equal(adapter.intervals.size,0);assert.equal(h.socketEvents.size,0);
  });
});
function fixture(t,platform='whatsapp',{inheritedInvoke=false,inheritedModel=false,mediaExport='direct',peerKind='private'}={}){
  const calls=[],nativePromises=[],notifications=[],events=new Map(),pageEvents=new Map(),owner={value:'16660000000@c.us'},peer=platform==='telegram-k'?(peerKind==='private'?'123456':'-123456'):'15550000000@lid';
  class Prep{constructor(){this.mediaData={};}sendToChat(input){calls.push({receiver:this,input,caption:input.options.caption});return Promise.resolve({sent:true});}}
  const prep=new Prep(),chat={id:{_serialized:peer}},options={caption:'公开附言'};
  const originalAttachment={},modelCalls=[];
  class AttachMedia{constructor(){this.mediaPrep=prep;this.caption=options.caption;this.originalAttachment=originalAttachment;}sendToChat(input){modelCalls.push({receiver:this,input});return this.mediaPrep.sendToChat(input);}}
  if(inheritedModel){const sendToChat=AttachMedia.prototype.sendToChat;delete AttachMedia.prototype.sendToChat;Object.setPrototypeOf(AttachMedia.prototype,{sendToChat});}
  const mediaModel=new AttachMedia(),mediaModels=[mediaModel],attachMediaContents={getModelsArray:()=>mediaModels};
  if(platform!=='telegram-k')chat.attachMediaContents=attachMediaContents;
  const nativePeer={_:peerKind==='private'?'user':'channel',id:123456,pFlags:peerKind==='group'?{megagroup:true}:peerKind==='channel'?{broadcast:true}:{}};
  const proxy={mirrors:{peers:{[peer]:nativePeer}},getTabState:()=>({accountNumber:1}),invoke(...args){calls.push({args,caption:args[1]?.args?.[0]?.caption});const result=Promise.resolve({sent:true});nativePromises.push(result);return result;}};
  if(inheritedInvoke){const invoke=proxy.invoke;delete proxy.invoke;Object.setPrototypeOf(proxy,{invoke});}
  const root={myId:987654,addEventListener(name,fn){events.set(name,fn);},removeEventListener(name,fn){if(events.get(name)===fn)events.delete(name);}};
  const socketEvents=new Map(),socket={state:'CONNECTED',hasSynced:true,on(name,fn){socketEvents.set(name,fn);},off(name,fn){if(socketEvents.get(name)===fn)socketEvents.delete(name);}};
  const window={require:name=>name==='WAWebAttachMediaModel'?{AttachMedia}:name==='WAWebMediaPrep'?(mediaExport==='direct'?Prep:{default:Prep}):name==='WAWebSendHdImagePair'?{sendHdImagePair:()=>Promise.resolve({sent:true})}:name==='WAWebCollections'?{Chat:{get:()=>chat}}:name==='WAWebSocketModel'?{Socket:socket}:name==='WAWebUserPrefsMeUser'?{getMaybeMePnUser:()=>({_serialized:owner.value})}:(()=>{throw Error('Unknown native module');})(),apiManagerProxy:proxy,rootScope:root,postMessage:value=>notifications.push(value),addEventListener(name,listener){if(!pageEvents.has(name))pageEvents.set(name,[]);pageEvents.get(name).push(listener);},removeEventListener(name,listener){pageEvents.set(name,(pageEvents.get(name)||[]).filter(value=>value!==listener));}};window.top=window;
  const context=vm.createContext({window,location:{origin:platform==='telegram-k'?'https://web.telegram.org':'https://web.whatsapp.com',pathname:platform==='telegram-k'?'/k/':'/'},crypto:{randomUUID},setTimeout,clearTimeout,console});
  vm.runInContext(contextPageSource,context);context.installTelegramContextReaderInMainWorld();vm.runInContext(pageSource,context);const page=context.reconcileManualCaptionsInMainWorld;
  const command=(action,extra={})=>page({action,platform,pageToken:'caption-test-page',configRevision:1,conversationKey:platform+':'+peer,enabled:true,outgoing:true,prohibitChinese:false,...extra});
  assert.equal(command('configure').state,'ready');
  t.after(()=>command('disable'));
  const invoke=()=>platform==='telegram-k'?proxy.invoke('manager',{name:'appMessagesManager',method:'sendGrouped',args:[{peerId:Number(peer),caption:options.caption,sendFileDetails:[]}],accountNumber:1},false):prep.sendToChat({chat,options});
  const invokeModel=()=>mediaModel.sendToChat({chat,options});
  return {command,page,window,context,owner,proxy,root,events,pageEvents,calls,nativePromises,notifications,prep,chat,options,peer,invoke,invokeModel,Prep,AttachMedia,modelCalls,socket,socketEvents,nativePeer,mediaModel,mediaModels,attachMediaContents,originalAttachment};
}

function startupFixture(t,platform='whatsapp',options){
  const h=fixture(t,platform,options),listeners=h.pageEvents,ipcListeners=new Map(),nativeCommands=[],requests=[],sent=[],intervals=new Map();let sequence=0;
  const dispatch=(type,event)=>{for(const listener of listeners.get(type)||[]){listener(event);if(event.stopped)break;}};
  h.window.addEventListener=(type,listener)=>{if(!listeners.has(type))listeners.set(type,[]);listeners.get(type).push(listener);};
  h.window.postMessage=value=>{h.notifications.push(value);queueMicrotask(()=>dispatch('message',{source:h.window,data:value}));};
  const electron={ipcRenderer:{on:(channel,listener)=>ipcListeners.set(channel,listener),send:(channel,payload)=>sent.push({channel,payload:plain(payload)}),invoke:(channel,payload)=>new Promise((resolve,reject)=>requests.push({channel,payload:plain(payload),resolve,reject}))},contextBridge:{executeInMainWorld:({func,args})=>{nativeCommands.push(plain(args[0]));return Reflect.apply(func,undefined,args);}}};
  Object.assign(h.context,{process:{isMainFrame:true},queueMicrotask,require:name=>{assert.equal(name,'electron');return electron;},setInterval:listener=>{const id=++sequence;intervals.set(id,listener);return id;},clearInterval:id=>intervals.delete(id)});
  // The production startup and main-world function both run unchanged. These
  // explicit callback inputs exercise event filtering, not real trusted input.
  vm.runInContext(source.slice(source.indexOf('(function startManualCaptionAdapter')),h.context);
  const config={platform,pageToken:'caption-test-page',configRevision:1,conversationKey:platform+':'+h.peer,translation:{outgoing:true,prohibitChinese:false},settings:{readOnlyInspection:false}};
  ipcListeners.get('free:chat:config')({},config);
  t.after(()=>{dispatch('pagehide',{});assert.equal(intervals.size,0);});
  return {...h,dispatch,nativeCommands,requests,sent,ipcListeners,config};
}

test('TGK生产callback群频道关闭时原Promise与媒体参数不变，中文门独立且无需翻译IPC',async t=>{
  for(const peerKind of ['group','channel'])for(const outgoing of [false,true])for(const prohibitChinese of [false,true])await t.test(`${peerKind}/${outgoing}/${prohibitChinese}`,async t=>{
    const h=startupFixture(t,'telegram-k',{peerKind}),config={...h.config,configRevision:2,conversationType:peerKind,accountGroupTranslation:false,translation:{outgoing,group:true,prohibitChinese}};
    h.ipcListeners.get('free:chat:config')({},config);
    if(prohibitChinese){await assert.rejects(h.invoke(),/汉字/);assert.equal(h.calls.length,0);}
    else{const operation=h.invoke();assert.equal(operation,h.nativePromises[0]);await operation;assert.equal(h.calls[0].caption,'公开附言');assert.equal(h.calls[0].args[1].args[0].peerId,Number(h.peer));assert.deepEqual(h.calls[0].args[1].args[0].sendFileDetails,[]);}
    h.options.caption='Public unchanged caption';const operation=h.invoke();assert.equal(operation,h.nativePromises.at(-1));await operation;assert.equal(h.calls.at(-1).caption,'Public unchanged caption');assert.equal(h.requests.length,0);
  });
});

test('双WA无附言共享调用在owner与多目标识别前严格透传原Promise、receiver及args',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const caption of [undefined,null,'',' \n\t'])for(const shape of ['missing-owner','multiple-targets'])await t.test(`${platform}/${String(caption)}/${shape}`,async t=>{
    const h=fixture(t,platform),nativeCalls=[],nativePromise=Promise.resolve({native:true});
    h.command('disable');h.Prep.prototype.sendToChat=function(...args){nativeCalls.push({receiver:this,args});return nativePromise;};h.command('configure');
    const input={chat:shape==='multiple-targets'?[h.chat,{id:{_serialized:'19990000000@g.us'}}]:h.chat,options:{caption}},extra={publicNativeExtra:true},args=[input,extra,123];
    if(shape==='missing-owner')h.owner.value='';
    const result=h.prep.sendToChat(...args);result?.catch(()=>{});
    assert.equal(result,nativePromise,'无附言必须返回完全相同的原生Promise');await result;
    assert.equal(nativeCalls.length,1);assert.equal(nativeCalls[0].receiver,h.prep);
    for(let index=0;index<args.length;index++)assert.equal(nativeCalls[0].args[index],args[index]);
    assert.equal(input.options.caption,caption);assert.equal(h.command('next').state,'idle');assert.equal(h.notifications.length,0,'无附言不得排队或请求翻译');
  });
});

test('双WA不属于当前原生手动附件collection的Prep调用保留原Promise且不请求翻译',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const mode of ['foreign-prep','foreign-chat','empty-collection'])await t.test(`${platform}/${mode}`,async t=>{
    const h=startupFixture(t,platform),nativeCalls=[],nativePromise=Promise.resolve({native:true});
    h.command('disable');h.Prep.prototype.sendToChat=function(...args){nativeCalls.push({receiver:this,args});return nativePromise;};h.command('configure');
    if(mode==='empty-collection')h.mediaModels.length=0;
    const receiver=mode==='foreign-prep'?new h.Prep():h.prep,input={chat:mode==='foreign-chat'?{id:{_serialized:'19990000000@g.us'}}:h.chat,options:{caption:'Unrelated native caption'}},args=[input,{sameNativeArgument:true}];
    const result=receiver.sendToChat(...args);result?.catch(()=>{});
    assert.equal(result,nativePromise);await result;await new Promise(setImmediate);
    assert.equal(nativeCalls.length,1);assert.equal(nativeCalls[0].receiver,receiver);for(let index=0;index<args.length;index++)assert.equal(nativeCalls[0].args[index],args[index]);
    assert.equal(input.options.caption,'Unrelated native caption');assert.equal(h.requests.length,0);
  });
});

test('TGK附言与生产metadata reader共用私聊/群/频道类型，未知不靠负号放行',async t=>{
  for(const peerKind of ['private','group','channel']){
    const h=fixture(t,'telegram-k',{peerKind});h.command('arm');const operation=h.invoke(),request=h.command('next');assert.equal(request.conversationType,peerKind);assert.equal(h.calls.length,0);h.command('resolve',{requestId:request.requestId,ok:true,text:'Approved native caption'});await operation;assert.equal(h.calls.length,1);
  }
  const h=fixture(t,'telegram-k');delete h.window[Symbol.for('flyme.telegram.context.v1')];h.command('arm');await assert.rejects(h.invoke(),/未可靠识别/);assert.equal(h.calls.length,0);assert.equal(h.options.caption,'公开附言');h.options.caption=undefined;assert.deepEqual(await h.invoke(),{sent:true});assert.equal(h.calls.length,1);
});

test('TGK root或槽位读取器未就绪时固定sendGrouped门仍拒绝中文，其他RPC和无附言保持原生路径',async t=>{
  for(const missing of ['root','getTabState']){
    const h=fixture(t,'telegram-k');h.command('disable');if(missing==='root')h.window.rootScope=null;else delete h.proxy.getTabState;
    assert.equal(h.command('configure',{outgoing:false,prohibitChinese:true}).state,'unavailable');
    await assert.rejects(h.invoke(),/未可靠识别/);assert.equal(h.calls.length,0);
    await h.proxy.invoke('manager',{name:'appMessagesManager',method:'getMessage',args:[],accountNumber:1},false);assert.equal(h.calls.length,1);
    h.options.caption=undefined;await h.invoke();assert.equal(h.calls.length,2);h.command('disable');
  }
});

test('TGK仅固定sendGrouped门控，其他RPC透传；后台任务可使用明确original方法',async t=>{
  const h=fixture(t,'telegram-k');await h.proxy.invoke('manager',{name:'appMessagesManager',method:'getMessage',args:[],accountNumber:1},false);assert.equal(h.calls.length,1);
  h.command('arm');const operation=h.invoke();assert.equal(h.calls.length,1);const request=h.command('next');assert.equal(request.conversationId,h.peer);
  h.command('resolve',{requestId:request.requestId,ok:true,text:'Translated media caption'});await operation;assert.equal(h.calls[1].caption,'Translated media caption');
  const original=h.proxy.invoke[Symbol.for('free.rebuild.caption.original.v1')];await Reflect.apply(original,h.proxy,['manager',{name:'appMessagesManager',method:'sendGrouped',args:[{caption:'Task raw caption'}],accountNumber:1},false]);assert.equal(h.calls[2].caption,'Task raw caption');
});

test('TGK实例继承的invoke也接手动门控，关闭后恢复继承关系不遗留自有方法',async t=>{
  const h=fixture(t,'telegram-k',{inheritedInvoke:true});h.command('arm');const operation=h.invoke(),request=h.command('next');assert.equal(h.calls.length,0);assert.equal(request.state,'pending');h.command('resolve',{requestId:request.requestId,ok:true,text:'Inherited native caption'});await operation;assert.equal(h.calls[0].caption,'Inherited native caption');h.command('disable');assert.equal(Object.hasOwn(h.proxy,'invoke'),false);
});
test('TGK账号切换事件及slot变化使已翻译的旧附件提交失效',async t=>{
  for(const mutation of ['event','slot','owner']){
    const h=fixture(t,'telegram-k');h.command('arm');const operation=h.invoke(),rejection=assert.rejects(operation,/变化|未完成|保留/),request=h.command('next');
    if(mutation==='event')h.events.get('account_switched')();else if(mutation==='slot')h.proxy.getTabState=()=>({accountNumber:2});else h.root.myId=654321;
    h.command('resolve',{requestId:request.requestId,ok:true,text:'Old owner'});await rejection;assert.equal(h.calls.length,0);
  }
});

