'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8');
function section(start,end){const a=source.indexOf(start),b=source.indexOf(end,a+start.length);assert.ok(a>=0&&b>a);return source.slice(a,b);}
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
function harness(){
  const save=deferred(),nextView=deferred(),toasts=[];let form,shown=0,syncCalls=0;
  const modal={open:false,dataset:{},classList:{add(){},remove(){},toggle(){}},removeAttribute(){},showModal(){this.open=true;shown++;}};
  const error={textContent:'',hidden:true},cancel={};
  const content={set innerHTML(_){form={id:'reply-form',elements:{title:{value:'Public title'},text:{value:'Public reply'},group:{value:'Public group'}},buttons:[{disabled:false},{disabled:true}],reportValidity:()=>true};error.textContent='';error.hidden=true;}};
  const scope={state:{quickReplies:[]},modalSerial:0,modalActive:false,chatRequest:null,accountGroupPrompt:null,
    ui:(parts,...values)=>parts.reduce((s,part,i)=>s+part+(values[i]??''),''),escapeHTML:String,errorMessage:e=>e.message,
    $:selector=>selector==='#modal'?modal:selector==='#modal-content'?content:selector==='#reply-form'?form:selector==='#reply-cancel'?cancel:selector==='#modal-error'?error:{focus(){}},
    $$:(_selector,target)=>target.buttons,closeContextMenu(){},syncView:()=>++syncCalls===1?Promise.resolve():nextView.promise,cancelPendingChat:async()=>{},
    mutate:()=>save.promise,toast:message=>toasts.push(message)};
  const context=vm.createContext(scope);
  vm.runInContext('function finishModal(){modalSerial++;modalActive=false;$("#modal").open=false;}',context);
  vm.runInContext(section('async function showModal(','function finishModal()')+section('function closeModal()','async function cancelPendingChat()')+section('function modalError(','async function confirmAction(')+section('async function replyModal(','async function copy(')+'\nconst originalSubmit=submitModal;submitModal=(...args)=>globalThis.submission=originalSubmit(...args);',context);
  return{scope,modal,error,save,nextView,toasts,shown:()=>shown,form:()=>form,open:()=>vm.runInContext('replyModal()',context),close:()=>vm.runInContext('closeModal()',context),submit:()=>{form.onsubmit({preventDefault(){},currentTarget:form});return scope.submission;}};
}
test('旧保存先返回、新showView后返回，新弹窗仍正常打开',async()=>{
  const h=harness();await h.open();const old=h.form(),saving=h.submit();assert.ok(old.buttons.every(b=>b.disabled));h.close();
  const opening=h.open();await new Promise(setImmediate);const owner=h.scope.modalSerial;
  h.save.resolve();await saving;assert.equal(h.scope.modalSerial,owner);
  h.nextView.resolve();await opening;assert.equal(h.modal.open,true);assert.equal(h.shown(),2);assert.notEqual(h.form(),old);assert.deepEqual(h.toasts,[]);
});
test('旧保存失败不能污染新弹窗或恢复新表单的按钮',async()=>{
  const h=harness();await h.open();const saving=h.submit();h.close();const opening=h.open();h.nextView.resolve();await opening;
  const current=h.form();h.save.reject(Error('PUBLIC_OLD_FAILURE'));await saving;
  assert.equal(h.modal.open,true);assert.equal(h.error.hidden,true);assert.equal(h.error.textContent,'');assert.equal(current.buttons[0].disabled,false);assert.equal(current.buttons[1].disabled,true);
});
test('当前快捷回复保存成功只关闭所属弹窗并提示成功',async()=>{
  const h=harness();await h.open();const saving=h.submit();h.save.resolve();await saving;assert.equal(h.modal.open,false);assert.deepEqual(h.toasts,['快捷回复已保存']);
});
test('当前表单保存失败保留草稿并恢复原按钮状态',async()=>{
  const h=harness();await h.open();const form=h.form(),saving=h.submit();h.save.reject(Error('PUBLIC_CURRENT_FAILURE'));await saving;
  assert.equal(h.modal.open,true);assert.equal(h.error.hidden,false);assert.equal(h.error.textContent,'PUBLIC_CURRENT_FAILURE');assert.equal(form.elements.text.value,'Public reply');assert.equal(form.buttons[0].disabled,false);assert.equal(form.buttons[1].disabled,true);
});
