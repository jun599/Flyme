'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {readLoginStartupStatus,updateLoginStartup}=require('../src/login-startup.cjs');
const executable='D:\\free2号\\runtime\\electron.exe';
function fake(){
  const value={items:[],reads:[],writes:[],readError:false,setError:false,silent:false,afterSetError:false};
  value.app={
    getLoginItemSettings(options){value.reads.push(structuredClone(options));if(value.readError)throw Error('fixture read failed');return{openAtLogin:false,executableWillLaunchAtLogin:value.items.some(item=>item.enabled),launchItems:structuredClone(value.items)};},
    setLoginItemSettings(options){
      value.writes.push(structuredClone(options));if(value.setError)throw Error('fixture set failed');if(value.silent)return;
      value.items=value.items.filter(item=>!(item.scope==='user'&&item.name.toLowerCase()===options.name.toLowerCase()));
      if(options.openAtLogin)value.items.push({name:options.name,path:options.path,args:[...options.args],scope:'user',enabled:options.enabled!==false});
      if(value.afterSetError){value.afterSetError=false;throw Error('fixture partial native failure');}
    }
  };
  value.name=readLoginStartupStatus({app:value.app,execPath:executable}).name;value.reads=[];
  value.owned=(extra={})=>({name:value.name,path:executable,args:[],scope:'user',enabled:true,...extra});
  return value;
}
const update=(f,options={})=>updateLoginStartup({app:f.app,execPath:executable,previous:{autoLaunch:false},next:{autoLaunch:true,startMinimized:true},input:{autoLaunch:true},persist:()=>{},...options});

test('只读启动状态按自有user/name/path/args识别，不用legacy openAtLogin且不写OS',()=>{
  const f=fake();f.items=[f.owned(),f.owned({name:'OtherLoginItem'})];const status=readLoginStartupStatus({app:f.app,execPath:executable});assert.equal(status.registered,true);assert.equal(status.enabled,true);assert.equal(status.otherLoginItems,1);assert.equal(status.openAsHiddenSupported,false);assert.equal(f.writes.length,0);assert.deepEqual(f.reads.at(-1),{path:executable,args:[]});
  const same=readLoginStartupStatus({app:f.app,execPath:'d:/FREE2号/runtime/ELECTRON.exe'});assert.equal(same.name,status.name);assert.equal(same.registered,true);
  assert.notEqual(readLoginStartupStatus({app:f.app,execPath:'D:\\other-app\\Free-Rebuild.exe'}).name,status.name);
});
test('普通保存、startMinimized变化及显式未变autoLaunch只读并保存，不注册或删除',()=>{
  for(const patch of [{input:{theme:'dark'},previous:{autoLaunch:false},next:{autoLaunch:false}},{input:{startMinimized:true},previous:{autoLaunch:true},next:{autoLaunch:true,startMinimized:true}},{input:{autoLaunch:false},previous:{autoLaunch:false},next:{autoLaunch:false}}]){
    const f=fake();let saves=0;update(f,{...patch,persist:()=>saves++});assert.equal(saves,1);assert.equal(f.writes.length,0);assert.equal(f.reads.length,1);
  }
  const f=fake();f.readError=true;let saves=0;const status=update(f,{previous:{},next:{},input:{theme:'light'},persist:()=>saves++});assert.equal(status.available,false);assert.equal(status.registered,null);assert.equal(saves,1);assert.equal(f.writes.length,0);
});
test('显式启用只写当前exe的哈希自有项并核对，44不虚构openAsHidden',()=>{
  const f=fake();let saves=0;const status=update(f,{persist:()=>{saves++;assert.equal(f.items.length,1);}});assert.equal(saves,1);assert.equal(status.registered,true);assert.equal(status.changed,true);assert.equal(status.enabled,true);assert.deepEqual(f.writes,[{name:f.name,path:executable,args:[],openAtLogin:true,enabled:true}]);assert.equal('openAsHidden'in f.writes[0],false);
});
test('禁用仅删除已确认自有项，其他项和machine项不误删',()=>{
  const f=fake();f.items=[f.owned(),f.owned({name:'OtherLoginItem',path:'C:\\other\\foreign.exe',scope:'machine'})];const other=structuredClone(f.items[1]);const status=update(f,{previous:{autoLaunch:true},next:{autoLaunch:false},input:{autoLaunch:false}});assert.equal(status.registered,false);assert.deepEqual(f.items,[other]);assert.equal(f.writes[0].openAtLogin,false);
  const missing=fake();missing.items=[missing.owned({name:'OtherLoginItem'})];update(missing,{previous:{autoLaunch:true},next:{autoLaunch:false},input:{autoLaunch:false}});assert.equal(missing.writes.length,0);assert.equal(missing.items.length,1);
});
test('发现同name异路径、machine归属、不同args或重复项时拒绝写入和持久化',()=>{
  for(const change of [{path:'C:\\foreign\\program.exe'},{scope:'machine'},{args:['--foreign']},{enabled:'unknown'}]){
    const f=fake();f.items=[f.owned(change)];let saves=0;assert.throws(()=>update(f,{persist:()=>saves++}),error=>error.code==='LOGIN_STARTUP_CONFLICT');assert.equal(saves,0);assert.equal(f.writes.length,0);
  }
  const f=fake();f.items=[f.owned(),f.owned()];assert.equal(readLoginStartupStatus({app:f.app,execPath:executable}).conflict,true);assert.throws(()=>update(f),/归属冲突/);assert.equal(f.writes.length,0);
});
test('原生设置抛错或静默未生效时不保存，部分修改后抛错会恢复原状态',()=>{
  for(const mode of ['setError','silent','afterSetError']){
    const f=fake();f[mode]=true;let saves=0;assert.throws(()=>update(f,{persist:()=>saves++}),error=>error.code==='LOGIN_STARTUP_NOT_SAVED');assert.equal(saves,0);assert.deepEqual(f.items,[]);
  }
});
test('持久化失败恢复新增前的空状态以及原禁用项enabled状态，其他项保留',()=>{
  const f=fake();f.items=[f.owned({name:'OtherLoginItem'})];const original=structuredClone(f.items);assert.throws(()=>update(f,{persist:()=>{throw Error('fixture disk failed');}}),error=>error.code==='LOGIN_STARTUP_NOT_SAVED');assert.deepEqual(f.items,original);assert.deepEqual(f.writes.map(item=>item.openAtLogin),[true,false]);
  const disabled=fake();disabled.items=[disabled.owned({enabled:false})];const before=structuredClone(disabled.items);assert.throws(()=>update(disabled,{persist:()=>{throw Error('fixture disk failed');}}),/已恢复原状态/);assert.deepEqual(disabled.items,before);assert.equal(disabled.writes.at(-1).enabled,false);
  const already=fake();already.items=[already.owned({name:already.name.toUpperCase(),path:'d:\\FREE2号\\runtime\\electron.exe'})];const existing=structuredClone(already.items);assert.throws(()=>update(already,{persist:()=>{throw Error('fixture disk failed');}}),/已恢复原状态/);assert.deepEqual(already.items,existing);
});
test('删除后持久化失败恢复原项路径/参数/批准状态，回滚失败明确报错',()=>{
  const f=fake();f.items=[f.owned({path:'d:\\FREE2号\\runtime\\electron.exe',enabled:false})];const original=structuredClone(f.items);assert.throws(()=>update(f,{previous:{autoLaunch:true},next:{autoLaunch:false},input:{autoLaunch:false},persist:()=>{throw Error('fixture disk failed');}}),error=>error.code==='LOGIN_STARTUP_NOT_SAVED');assert.deepEqual(f.items,original);
  const broken=fake();assert.throws(()=>update(broken,{persist:()=>{broken.setError=true;throw Error('fixture disk failed');}}),error=>error.code==='LOGIN_STARTUP_ROLLBACK_FAILED'&&/恢复失败/.test(error.message));assert.equal(broken.items.length,1);
});
test('自有状态无法读取不进行显式变更，非法或非显式autoLaunch变更拒绝',()=>{
  const f=fake();f.readError=true;let saves=0;assert.throws(()=>update(f,{persist:()=>saves++}),error=>error.code==='LOGIN_STARTUP_UNAVAILABLE');assert.equal(saves,0);assert.equal(f.writes.length,0);
  for(const patch of [{input:{autoLaunch:'true'}},{input:{}},{input:{autoLaunch:false}},{next:{autoLaunch:1}}])assert.throws(()=>update(fake(),patch),/布尔|显式/);
  assert.throws(()=>readLoginStartupStatus({app:f.app,execPath:'relative.exe'}),/绝对exe/);
});
