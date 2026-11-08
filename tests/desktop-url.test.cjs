'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {URL,pathToFileURL,fileURLToPath}=require('node:url');
const source=fs.readFileSync(require.resolve('../src/main.cjs'),'utf8');
function section(first,last){const start=source.indexOf(first),end=source.indexOf(last,start+first.length);assert.ok(start>=0&&end>start,`Missing production section: ${first}`);return source.slice(start,end);}
const defaultFile=path.join(os.tmpdir(),'public-desktop-url-fixture','ADMINI~1','中文 空格 #100%','src','renderer','index.html');
function harness(file=defaultFile){
  const calls=[],handlers=new Map(),navigation=new Map(),frameURL=pathToFileURL(file).href,mainFrame={url:frameURL.replace(/%7e/ig,'~')};
  const scope={URL,pathToFileURL,fileURLToPath,frameURL,readOnlyInspection:false,
    win:{webContents:{mainFrame,on:(name,handler)=>navigation.set(name,handler)}},
    ipcMain:{handle:(name,handler)=>handlers.set(name,handler)},
    actions:{getState:input=>{calls.push(input);return{ok:true,input};},saveAccount:input=>{calls.push(input);return{saved:true};}},
  };
  const navigationBinding=source.split('\n').find(line=>line.includes("win.webContents.on('will-navigate',"));assert.ok(navigationBinding,'Production desktop navigation gate must exist');
  vm.runInNewContext(section('function isDesktopURL(','const DEMO=')+'\n'+navigationBinding+'\n'+section("  ipcMain.handle('free:invoke',",'  // Tray/taskbar'),scope);
  return{scope,calls,frameURL,mainFrame,isDesktopURL:scope.isDesktopURL,invoke:handlers.get('free:invoke'),navigate:navigation.get('will-navigate'),event:()=>({sender:scope.win.webContents,senderFrame:mainFrame})};
}

test('生产URL规范化接受同一文件的~编码差异及中文、空格、#、%文件名',()=>{
  for(const file of [defaultFile,path.join(os.tmpdir(),'public-desktop-url-fixture','中文目录','index 空格#100%.html')]){
    const h=harness(file);assert.equal(h.isDesktopURL(h.frameURL),true);assert.equal(h.isDesktopURL(h.mainFrame.url),true);
    assert.ok(h.frameURL.includes('%20'));assert.ok(h.frameURL.includes('%23'));assert.ok(h.frameURL.includes('%25'));
    assert.equal(h.isDesktopURL(h.frameURL.replace(/%20/g,' ').replace(encodeURIComponent('中文'),'中文')),true);
  }
  if(process.platform==='win32'){
    const h=harness('C:\\Users\\ADMINI~1\\AppData\\Local\\Temp\\public-fixture\\src\\renderer\\index.html');
    assert.equal(h.isDesktopURL('file:///C:/Users/ADMINI~1/AppData/Local/Temp/public-fixture/src/renderer/index.html'),true);
    assert.equal(h.isDesktopURL('file:///C:/Users/ADMINI%7e1/AppData/Local/Temp/public-fixture/src/renderer/index.html'),true);
  }
});

test('只允许该桌面文件，其他本地文件、网络、UNC与query/hash均拒绝',()=>{
  const h=harness();
  const denied=[pathToFileURL(path.join(path.dirname(defaultFile),'other.html')).href,pathToFileURL(path.join(path.dirname(defaultFile),'index.html.backup')).href,
    'https://public-fixture.invalid/index.html','http://localhost/index.html','data:text/html,public-fixture','javascript:void(0)',
    'file://public-fixture.invalid/share/index.html','file:////public-fixture.invalid/share/index.html','\\\\public-fixture.invalid\\share\\index.html',
    h.frameURL+'?fixture=1',h.frameURL+'#fixture',h.frameURL+'?',h.frameURL+'#'];
  for(const url of denied)assert.equal(h.isDesktopURL(url),false,`Must reject desktop origin: ${url}`);
});

test('非法URL及编码路径分隔符不能穿过桌面URL校验',()=>{
  const h=harness(),directory=h.frameURL.slice(0,h.frameURL.lastIndexOf('/'));
  const denied=[undefined,null,17,'','not a URL','file://[invalid','file:///C:/bad%ZZ/index.html',
    directory+'%2Findex.html',directory+'%2findex.html',directory+'%5Cindex.html',directory+'%5cindex.html'];
  for(const url of denied)assert.equal(h.isDesktopURL(url),false,`Must reject malformed URL: ${String(url)}`);
});

test('真实free:invoke处理器允许等价桌面URL，严格保留sender和mainFrame身份检查',async()=>{
  const h=harness(),input={fixture:'public'};
  assert.deepEqual(await h.invoke(h.event(),'getState',input),{ok:true,input});assert.equal(h.calls.length,1);
  const rejectedEvents=[{sender:{mainFrame:h.mainFrame},senderFrame:h.mainFrame},
    {sender:h.scope.win.webContents,senderFrame:{url:h.mainFrame.url}},
    {sender:{},senderFrame:{url:h.mainFrame.url}},
    {sender:h.scope.win.webContents,senderFrame:null},
    {sender:h.scope.win.webContents,senderFrame:undefined}];
  for(const event of rejectedEvents)await assert.rejects(h.invoke(event,'getState',{}),/无权调用桌面接口/);
  assert.equal(h.calls.length,1,'Matching URLs alone must not authorize another WebContents or frame');
});

test('真实IPC入口对可信sender仍拒绝其它URL，业务action及参数检查继续生效',async()=>{
  const h=harness();
  for(const url of ['https://public-fixture.invalid/',h.frameURL+'?fixture=1',h.frameURL+'#fixture',pathToFileURL(path.join(path.dirname(defaultFile),'other.html')).href]){
    h.mainFrame.url=url;await assert.rejects(h.invoke(h.event(),'getState',{}),/无权调用桌面接口/);
  }
  h.mainFrame.url=h.frameURL.replace(/%7e/ig,'~');
  for(const action of ['unknown','toString','__proto__',null])await assert.rejects(h.invoke(h.event(),action,{}),/未知桌面接口/);
  for(const input of [null,[],17,'public'])await assert.rejects(h.invoke(h.event(),'getState',input),/接口参数无效/);
  h.scope.readOnlyInspection=true;await assert.rejects(h.invoke(h.event(),'saveAccount',{}),/只读结构检查/);
  assert.equal(h.calls.length,0);assert.equal((await h.invoke(h.event(),'getState',{})).ok,true);
});

test('真实桌面will-navigate绑定放行同文件等价编码并阻止其它来源',()=>{
  const h=harness();let prevented=0;const event={preventDefault:()=>prevented++};
  h.navigate(event,h.mainFrame.url);h.navigate(event,h.frameURL);assert.equal(prevented,0);
  for(const url of ['https://public-fixture.invalid/',h.frameURL+'?fixture=1',h.frameURL+'#fixture',pathToFileURL(path.join(path.dirname(defaultFile),'other.html')).href])h.navigate(event,url);
  assert.equal(prevented,4);
});
