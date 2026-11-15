'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{randomUUID}=require('node:crypto');
const source=fs.readFileSync(require.resolve('../src/caption-preload.cjs'),'utf8'),pageSource=source.slice(0,source.indexOf('(function startManualCaptionAdapter'));
const fixtureSource=fs.readFileSync(require.resolve('./caption-preload.test.cjs'),'utf8'),helpers=fixtureSource.slice(fixtureSource.indexOf('function previewFixture('),fixtureSource.indexOf("\ntest('"));
const scope=vm.createContext({vm,assert,randomUUID,pageSource,source,plain:value=>JSON.parse(JSON.stringify(value)),setTimeout,clearTimeout,setImmediate,queueMicrotask,console});vm.runInContext(helpers,scope);
const tick=()=>new Promise(setImmediate);
function fixture(t,options={}){
  const {platform='whatsapp',outgoing=true,accountProhibitChinese=true,chatProhibitChinese=!accountProhibitChinese,widContract='class'}=options,caption=Object.hasOwn(options,'caption')?options.caption:'Public status caption';
  const h=scope.previewFixture(t,{platform,captions:[caption],outgoing,prohibitChinese:chatProhibitChinese});
  class Wid{constructor(value){this._serialized=value;const [user,server]=value.split('@');this.user=user;this.server=server;}isStatus(){return this.user.toLowerCase()==='status'&&this.server==='broadcast';}}
  h.modules.WAWebWid=widContract==='predicates'?{isWid:value=>value instanceof Wid,isStatus:value=>value instanceof Wid&&Wid.prototype.isStatus.call(value)}:{default:Wid};h.chat.id=new Wid('status@broadcast');h.props.theme='STATUS';
  h.configure({accountProhibitChinese,enabled:outgoing||chatProhibitChinese||accountProhibitChinese,conversationKey:'whatsapp:15550000000@lid'});
  const native=(options={caption},extra)=>{const input={chat:h.chat,options};return {input,invoke:()=>h.models[0].sendToChat(input,extra)};};
  return{...h,Wid,native};
}

test('生产callback当前群关闭不改变个人动态账号禁中文规则和原Promise',async t=>{
  for(const accountProhibitChinese of [false,true])await t.test(String(accountProhibitChinese),async t=>{
    const h=fixture(t,{caption:'公开动态',accountProhibitChinese}),adapter=scope.startPreviewAdapter(h);
    adapter.ipcListeners.get('free:chat:config')({},{...adapter.config,conversationType:'group',accountGroupTranslation:false,accountProhibitChinese,translation:{outgoing:true,group:true,prohibitChinese:false}});
    if(accountProhibitChinese){await assert.rejects(h.native({caption:'公开动态'}).invoke(),error=>error.code==='STATUS_CHINESE_PROHIBITED');assert.equal(h.calls.length,0);}
    else{const operation=h.native({caption:'公开动态'}).invoke();assert.equal(operation,h.promises[0]);await operation;assert.equal(h.calls[0].caption,'公开动态');}
    assert.equal(adapter.requests.length,0);h.dispatch('pagehide',false,h.window);
  });
});

test('双WA个人动态原生发布四种附言只遵守账号禁止中文，不使用自动翻译或最后聊天覆盖',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const caption of [undefined,'','Public status caption','公开动态附言'])for(const outgoing of [false,true])for(const accountProhibitChinese of [false,true])await t.test(`${platform}/${String(caption)}/${outgoing}/${accountProhibitChinese}`,async t=>{
    const h=fixture(t,{platform,caption,outgoing,accountProhibitChinese}),options={privacy:{audience:['public-contact'],setting:'allowList'},statusAttributions:{public:true},caption},before=JSON.stringify(options),call=h.native(options,{publicExtra:true});
    if(accountProhibitChinese&&/\p{Script=Han}/u.test(caption||'')){
      await assert.rejects(call.invoke(),error=>error.code==='STATUS_CHINESE_PROHIBITED');assert.equal(h.calls.length,0);
    }else{
      const operation=call.invoke();assert.equal(operation,h.promises[0],'return the exact original native Promise');await operation;assert.equal(h.calls.length,1);assert.equal(h.calls[0].input,call.input);assert.equal(h.calls[0].input.options,options);assert.equal(h.calls[0].caption,caption);
    }
    assert.equal(JSON.stringify(options),before);assert.equal(h.command('next').state,h.window[Symbol.for('free.rebuild.caption.v1')].enabled?'idle':'unavailable');assert.ok(!h.messages.some(x=>x.type==='free-rebuild-caption-pending-v1'),'Status never calls translation');
  });
});

test('STATUS预览可信发布同步检查中文并留在原预览，非中文不抢事件且保留隐私和媒体对象',async t=>{
  const blocked=fixture(t,{caption:'公开中文'}),event=blocked.dispatch('click',true,blocked.button);assert.equal(event.prevented,true);assert.equal(blocked.root.isConnected,true);assert.equal(blocked.idle.length,0);assert.match(blocked.status(),/动态附言含汉字.*未发布/);
  const pass=fixture(t,{caption:'Public caption'}),allowed=pass.dispatch('click',true,pass.button);assert.equal(allowed.prevented,undefined);assert.equal(pass.root.isConnected,false);await pass.flush();assert.equal(pass.calls.length,1);assert.equal(pass.calls[0].file,pass.models[0].originalAttachment);assert.equal(pass.models[0].caption,'Public caption');
});

test('精确原生Wid和模型是动态旁路前提，伪造isStatus或任意broadcast不能混入',async t=>{
  for(const change of ['plain-wid','wrong-status-method','foreign-broadcast','foreign-model','missing-account-policy'])await t.test(change,async t=>{
    const h=fixture(t);if(change==='plain-wid')h.chat.id={_serialized:'status@broadcast',isStatus:()=>true};if(change==='wrong-status-method')h.Wid.prototype.isStatus=()=>false;if(change==='foreign-broadcast')h.chat.id=new h.Wid('another@broadcast');if(change==='foreign-model')Object.setPrototypeOf(h.models[0],{sendToChat:h.AttachMedia.prototype.sendToChat});if(change==='missing-account-policy')h.configure({accountProhibitChinese:undefined});
    await assert.rejects(h.native().invoke());assert.equal(h.calls.length,0);
  });
});

test('状态预览到ui_idle间的账号、连接、原附件或附言变化拒绝旧调用；账号总开关在提交前重读',async t=>{
  for(const change of ['owner','socket','attachment','caption','policy'])await t.test(change,async t=>{
    const h=fixture(t,{caption:change==='policy'?'公开动态':'Public caption',accountProhibitChinese:change!=='policy'});h.dispatch('click',true,h.button);assert.equal(h.idle.length,1);
    if(change==='owner')h.owner.value='17770000000@c.us';if(change==='socket'){h.socket.state='DISCONNECTED';h.socketEvents.get('change:state')();}if(change==='attachment')h.models[0].originalAttachment={changed:true};if(change==='caption')h.models[0].caption='Changed public caption';if(change==='policy')h.configure({accountProhibitChinese:true});
    await assert.rejects(h.flush(),error=>error.code===(change==='policy'?'STATUS_CHINESE_PROHIBITED':'STATUS_CONTEXT_UNAVAILABLE'));assert.equal(h.calls.length,0);assert.ok(h.messages.some(x=>x.type==='free-rebuild-status-blocked-v1'));
  });
});

test('新版命名Wid谓词没有default仍识别双WA动态，空附言保真，中文遵守账号总开关',async t=>{
  for(const platform of ['whatsapp','whatsapp-pure'])for(const caption of [undefined,'','Public caption','公开动态'])for(const accountProhibitChinese of [false,true])await t.test(`${platform}/${String(caption)}/${accountProhibitChinese}`,async t=>{
    const h=fixture(t,{platform,caption,accountProhibitChinese,widContract:'predicates'});
    assert.equal(h.modules.WAWebWid.default,undefined);assert.equal(h.models[0].caption,caption);
    const event=h.dispatch('click',true,h.button);
    if(accountProhibitChinese&&/\p{Script=Han}/u.test(caption||'')){assert.equal(event.prevented,true);assert.equal(h.calls.length,0);assert.equal(h.idle.length,0);}
    else{assert.equal(event.prevented,undefined);await h.flush();assert.equal(h.calls.length,1);assert.equal(h.calls[0].caption,caption);assert.equal(h.calls[0].file,h.models[0].originalAttachment);}
    assert.ok(!h.messages.some(x=>x.type==='free-rebuild-caption-pending-v1'));
  });
});

test('命名Wid谓词必须同时确认类型和Status，拒绝伪对象、其他broadcast和接口身份更换',async t=>{
  for(const change of ['plain-wid','foreign-broadcast','false-isWid','false-isStatus','module','isWid','isStatus','loader'])await t.test(change,async t=>{
    const h=fixture(t,{widContract:'predicates'}),native=h.modules.WAWebWid;
    if(change==='plain-wid')h.chat.id={_serialized:'status@broadcast',isStatus:()=>true};
    if(change==='foreign-broadcast')h.chat.id=new h.Wid('another@broadcast');
    if(change==='false-isWid'||change==='false-isStatus'){
      native[change==='false-isWid'?'isWid':'isStatus']=()=>false;
      native.default=h.Wid;h.configure({accountProhibitChinese:true});
    }
    if(change==='module')h.modules.WAWebWid={...native};
    if(change==='isWid')native.isWid=value=>value instanceof h.Wid;
    if(change==='isStatus')native.isStatus=value=>value instanceof h.Wid&&value.isStatus();
    if(change==='loader'){const loader=h.window.require;h.window.require=name=>loader(name);}
    await assert.rejects(h.native().invoke(),error=>change==='foreign-broadcast'?/原生附件或发送对象已变化/.test(error.message):error.code==='STATUS_CONTEXT_UNAVAILABLE');assert.equal(h.calls.length,0);
  });
});

test('原生重新准备同一附件不因prep换对象误拦，最终仍检查账号中文策略及原生错误',async t=>{
  for(const widContract of ['class','predicates'])for(const outcome of ['allowed','native-error','chinese-policy'])await t.test(`${widContract}/${outcome}`,async t=>{
    const h=fixture(t,{widContract,caption:outcome==='chinese-policy'?'公开动态':'Public caption',accountProhibitChinese:outcome!=='chinese-policy'});
    h.dispatch('click',true,h.button);assert.equal(h.idle.length,1);
    const original=h.models[0].originalAttachment,reprepared=new h.Prep(original);h.models[0].mediaPrep=reprepared;
    if(outcome==='chinese-policy')h.configure({accountProhibitChinese:true});
    if(outcome==='native-error')h.runtime.error=new Error('Public native processing failed');
    if(outcome==='allowed'){await h.flush();assert.equal(h.calls.length,1);assert.equal(h.calls[0].receiver,reprepared);assert.equal(h.calls[0].file,original);}
    else if(outcome==='native-error'){await assert.rejects(h.flush(),error=>error===h.runtime.error);assert.equal(h.calls.length,1);}
    else{await assert.rejects(h.flush(),error=>error.code==='STATUS_CHINESE_PROHIBITED');assert.equal(h.calls.length,0);}
  });
});

test('缺React手势票据的已核原生动态仍可提交，不写冻结options或篡改附言',async t=>{
  const h=fixture(t),options=Object.freeze({caption:'Public unchanged',privacy:Object.freeze({contacts:['public-only']}),statusPostFunnelContext:Object.freeze({public:true})}),call=h.native(options);const promise=call.invoke();assert.equal(promise,h.promises[0]);await promise;assert.equal(h.calls[0].input.options,options);assert.equal(options.caption,'Public unchanged');
});

test('普通聊天handed保留薄hook期间关闭全部保护，新的原生动态保持透传而非误报未就绪',async t=>{
  const h=fixture(t,{caption:'Public ordinary caption',accountProhibitChinese:false});h.chat.id=new h.Wid('15550000000@lid');h.props.theme='ATTACH';h.dispatch('click',true,h.button);await scope.approvePreview(h,'Public approved');const state=h.window[Symbol.for('free.rebuild.caption.v1')];assert.equal(state.wa.pendingHandoffs,1);
  h.configure({enabled:false,outgoing:false,prohibitChinese:false,accountProhibitChinese:false});assert.equal(state.hooks.length,2);
  const model=new h.AttachMedia('公开动态',0),input={chat:{id:new h.Wid('status@broadcast')},options:{caption:'公开动态'}},operation=model.sendToChat(input);assert.equal(operation,h.promises[0]);await operation;assert.equal(h.calls[0].caption,'公开动态');assert.ok(!h.messages.some(x=>x.type==='free-rebuild-status-blocked-v1'));await h.flush();assert.equal(state.hooks.length,0);
});

test('生产startup按账号总开关安装状态保护，错误/新尝试只传固定元数据，不走聊天key过滤',async t=>{
  const h=fixture(t,{caption:'公开动态',outgoing:false,chatProhibitChinese:false}),adapter=scope.startPreviewAdapter(h);
  adapter.ipcListeners.get('free:chat:config')({},{...adapter.config,accountProhibitChinese:true,translation:{outgoing:false,prohibitChinese:false}});
  assert.equal(h.window[Symbol.for('free.rebuild.caption.v1')].enabled,true);await assert.rejects(h.native().invoke(),error=>error.code==='STATUS_CHINESE_PROHIBITED');await tick();
  const blocked=adapter.sent.find(x=>x.channel==='free:chat:status-blocked');assert.ok(blocked);assert.deepEqual(Object.keys(blocked.payload).sort(),['code','configRevision','pageToken']);assert.equal(blocked.payload.code,'chinese-prohibited');assert.equal(adapter.requests.length,0);
  h.models[0].caption='Public allowed';await h.native({caption:'Public allowed'}).invoke();await tick();const attempt=adapter.sent.find(x=>x.channel==='free:chat:status-attempt');assert.deepEqual(Object.keys(attempt.payload).sort(),['configRevision','pageToken']);assert.ok(!JSON.stringify(adapter.sent).includes('公开动态'));h.dispatch('pagehide',false,h.window);
});
