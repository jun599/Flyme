'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),read=file=>fs.readFileSync(path.join(root,file),'utf8');
const helper=read('scripts/installer/manage.cjs');
function declaration(name,next){const begin=helper.indexOf('function '+name+'('),end=helper.indexOf('\nfunction '+next+'(',begin);assert.ok(begin>=0&&end>begin);return helper.slice(begin,end);}

test('Flyme显示名称与旧版升级身份分开，顶部合并自动翻译且保留语言选择',()=>{
  const html=read('src/renderer/index.html'),main=read('src/main.cjs'),installer=read('scripts/installer.nsi'),packager=read('scripts/package-installer.cjs');
  assert.match(read('src/demo.html'),/<title>离线演示 · Flyme<\/title>/);
  assert.match(html,/<title>Flyme · 多账号工作台<\/title>/);assert.match(html,/<div class="window-brand"><span id="window-brand-title">Flyme<\/span><\/div>/);assert.match(html,/<h2>Flyme<\/h2>/);
  assert.match(html,/<label for="outgoing-to">对方语言<\/label>/);assert.match(html,/<label for="quick-to">我方语言<\/label>/);
  assert.match(html,/id="auto-translation-toggle"[^>]*class="switch-input"[^>]*type="checkbox"[^>]*aria-label="自动翻译"/);
  assert.doesNotMatch(html,/id="(?:incoming-toggle|outgoing-toggle|setting-self-manual|setting-self-auto)"/);
  assert.match(html,/独立生效：含汉字的正文或附言会被拦截/);
  assert.match(main,/app\.setName\('Flyme'\)/);assert.match(main,/candidate\.setToolTip\('Flyme'\)/);assert.match(main,/title:'Flyme'/);
  assert.match(main,/persist:free-rebuild-/);assert.match(installer,/InstallDir "\$LOCALAPPDATA\\Programs\\Free-Rebuild"/);assert.match(installer,/Uninstall\\FreeRebuildLocal/);
  assert.match(installer,/Name "Flyme 本地版"/);assert.match(installer,/"DisplayName" "Flyme 本地版"/);assert.match(installer,/\$DESKTOP\\Flyme\.lnk/);assert.match(installer,/\$INSTDIR\\Free-Rebuild\.exe/);
  assert.match(packager,/Flyme-\$\{version\}-windows-x64-setup\.exe/);assert.match(helper,/PRODUCT='free-rebuild-local'/);
});

test('自动翻译普通开关将内部单边开启显示为开启，账号保存统一双值且无旧己方自动翻译设置消费者',()=>{
  const renderer=read('src/renderer/app.js'),begin=renderer.indexOf('function renderAutoTranslationToggle('),end=renderer.indexOf('\nfunction renderSelectedAccount()',begin);
  assert.ok(begin>=0&&end>begin);assert.doesNotMatch(renderer,/setting-self-manual|setting-self-auto|settings\.pauseTransFromSelf\s*=/);
  const context={};vm.runInNewContext(renderer.slice(begin,end)+'\nglobalThis.render=renderAutoTranslationToggle;',context);
  for(const incoming of [false,true])for(const outgoing of [false,true]){
    const attributes={},input={indeterminate:false,setAttribute(key,value){attributes[key]=value;}},translation={incoming,outgoing},before=JSON.stringify(translation);
    context.render(input,translation);
    assert.equal(input.checked,incoming||outgoing);assert.equal(input.indeterminate,false);assert.equal(attributes['aria-checked'],String(incoming||outgoing));assert.equal(JSON.stringify(translation),before);
  }
  assert.match(renderer,/saveAccountTranslation\(\{incoming:checked,outgoing:checked\}\)/);
  assert.match(renderer,/incoming:fields\.autoTranslation\.checked,outgoing:fields\.autoTranslation\.checked/);
  assert.doesNotMatch(renderer,/autoTranslationTouched|translation-mixed|部分开启/);
});

test('渲染端当前有效翻译受账号总开关约束，聊天偏好与独立禁汉字设置保留',()=>{
  const renderer=read('src/renderer/app.js'),begin=renderer.indexOf('function effectiveTranslation()'),end=renderer.indexOf('\nfunction providerOptions(',begin);
  assert.ok(begin>=0&&end>begin);
  for(const accountOn of [false,true])for(const chatOn of [false,true]){
    const account={platform:'demo',translation:{incoming:accountOn,outgoing:accountOn,prohibitChinese:true,to:'zh',provider:'google'},chatSettings:{'public-peer':{translation:{incoming:chatOn,outgoing:chatOn,to:'fr'}}}},before=JSON.stringify(account);
    const context={selectedAccount:()=>account,conversation:()=>({id:'public-peer'}),state:{sharedStyles:{demo:{fontSize:20}}}};
    context.FlymeTranslationPolicy=require('../src/renderer/translation-policy.js');
    vm.runInNewContext(renderer.slice(begin,end)+'\nglobalThis.effective=effectiveTranslation();',context);
    assert.equal(context.effective.incoming,accountOn&&chatOn);assert.equal(context.effective.outgoing,accountOn&&chatOn);assert.equal(context.effective.prohibitChinese,true);assert.equal(context.effective.to,'fr');assert.equal(context.effective.provider,'google');assert.equal(context.effective.fontSize,20);assert.equal(JSON.stringify(account),before);
  }
  assert.match(renderer,/\$\('#auto-translation-toggle'\)\.disabled = !account \|\| \(\$\('#translation-scope'\)\.value === 'conversation' && !accountTranslationOn\)/);
  assert.match(renderer,/账号总开关已关闭；所有聊天仅显示原文，翻译区和入口隐藏，单独设置保留/);
  assert.match(read('src/renderer/index.html'),/id="setting-history-note">仅账号自动翻译开启时生效；关闭账号时不处理历史消息/);
});

test('标题栏版本与关于页面共用当前运行时版本，后续状态变化同步更新',()=>{
  const renderer=read('src/renderer/app.js'),start=renderer.indexOf('function renderAbout() {'),end=renderer.indexOf('\nfunction viewPayload()',start);
  assert.ok(start>=0&&end>start);
  const nodes=new Map(),scope={state:{runtime:{}},$:selector=>{if(!nodes.has(selector))nodes.set(selector,{setAttribute(name,value){this[name]=value;}});return nodes.get(selector);},t:(key,values={})=>key.replace(/\{(\w+)\}/g,(whole,name)=>values[name]??whole),ui:(parts,...values)=>parts.reduce((text,part,index)=>text+part+(values[index]??''),''),escapeHTML:String};
  vm.runInNewContext(renderer.slice(start,end)+'\nglobalThis.render=renderAbout;',scope);
  for(const version of ['0.1.16','9.2.7',undefined]){
    scope.state.runtime={version,electron:'public-electron',chrome:'public-chrome',node:'public-node'};scope.render();
    assert.equal(nodes.get('#window-brand-title').textContent,`Flyme ${version||'—'}`);
    assert.equal(nodes.get('#about-version').textContent,`版本 ${version||'—'}`);
    assert.equal(nodes.get('#restart-update').disabled,true);
    assert.equal(nodes.get('#restart-update').textContent,'重启更新');
  }
});

test('双品牌快捷方式检查与事务快照的PowerShell可解析，测试不会执行脚本或触碰系统',()=>{
  const scripts=[],sentinel=new Error('capture-only');
  for(const [name,next]of [['shortcuts','systemSnapshot'],['systemSnapshot','restoreSystem']]){
    const context=vm.createContext({powershell:script=>{scripts.push(script);throw sentinel;},UNINSTALL_REGISTRY:'public',sha256:()=> 'public',path});
    vm.runInContext(declaration(name,next),context);assert.throws(()=>context[name]('D:\\public-fixture'),error=>error===sentinel);
  }
  assert.equal(scripts.length,2);
  for(const script of scripts){
    const result=spawnSync(path.join(process.env.SystemRoot||'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; [void][scriptblock]::Create([Console]::In.ReadToEnd()); 'parsed'"],{input:script,encoding:'utf8',windowsHide:true,timeout:10000});
    assert.equal(result.status,0,result.stderr||result.error?.message);assert.equal(result.stdout.trim(),'parsed');
  }
});

test('回滚只恢复缺失旧链接，保留原样外部链接；归属变化拒绝覆盖',()=>{
  const base=path.join(root,'output/tests');fs.mkdirSync(base,{recursive:true});const directory=fs.mkdtempSync(path.join(base,'branding-')),transaction=path.join(directory,'transaction'),link=path.join(directory,'links','Free Rebuild.lnk');fs.mkdirSync(transaction);fs.mkdirSync(path.dirname(link));
  fs.writeFileSync(path.join(transaction,'link-0.lnk'),'public original foreign shortcut');fs.writeFileSync(link,'public original foreign shortcut');
  const context=vm.createContext({fs,path,sha256:value=>crypto.createHash('sha256').update(value).digest('hex'),powershell:()=>({status:0}),UNINSTALL_REGISTRY:'public',noLinks(){},shortcuts(){}});vm.runInContext(declaration('restoreSystem','transactionPath'),context);
  const snapshot={links:[{path:link,exists:true,backup:'link-0.lnk'}]};context.restoreSystem(directory,transaction,snapshot);assert.equal(fs.readFileSync(link,'utf8'),'public original foreign shortcut');
  fs.writeFileSync(link,'public changed unknown shortcut');assert.throws(()=>context.restoreSystem(directory,transaction,snapshot),/快捷方式归属变化/);assert.equal(fs.readFileSync(link,'utf8'),'public changed unknown shortcut');
  fs.unlinkSync(link);context.restoreSystem(directory,transaction,snapshot);assert.equal(fs.readFileSync(link,'utf8'),'public original foreign shortcut');
});

test('下载构建只接受Flyme及历史Free-Rebuild的同版本固定安装器名',()=>{
  const {installerFilename}=require('../scripts/build-download.cjs'),version='0.1.10';
  for(const brand of ['Flyme','Free-Rebuild']){const filename=`${brand}-${version}-windows-x64-setup.exe`;assert.equal(installerFilename(path.join('public-fixture',filename),version),filename);}
  for(const filename of ['Other-0.1.10-windows-x64-setup.exe','Flyme-0.1.9-windows-x64-setup.exe','Flyme-0.1.10-windows-x64-setup.exe.exe','Free-0.1.10-windows-x64-setup.exe'])assert.throws(()=>installerFilename(filename,version),/品牌与当前版本/);
});

test('实际ShellLink在output私有壳目录完成快照、旧品牌移除及逐字节恢复，注册表写入被stub',()=>{
  const base=path.join(root,'output/tests');fs.mkdirSync(base,{recursive:true});const directory=fs.mkdtempSync(path.join(base,'branding-shell-')),desktop=path.join(directory,'Desktop'),programs=path.join(directory,'Programs'),target=path.join(directory,'installed'),transaction=path.join(directory,'transaction');
  for(const folder of [desktop,programs,target,transaction,path.join(programs,'Free Rebuild')])fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(path.join(target,'Free-Rebuild.exe'),'public non-executable fixture');fs.writeFileSync(path.join(target,'Uninstall.exe'),'public non-executable fixture');
  const linkPaths=[path.join(desktop,'Free Rebuild.lnk'),path.join(programs,'Free Rebuild','Free Rebuild.lnk'),path.join(programs,'Free Rebuild','卸载 Free Rebuild.lnk')];
  const exec=(script,env={})=>{const result=spawnSync(path.join(process.env.SystemRoot||'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-Command',"[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);"+script],{encoding:'utf8',windowsHide:true,timeout:20000,env:{...process.env,...env}});assert.equal(result.status,0,result.stderr||result.error?.message);return result;};
  exec(String.raw`$ErrorActionPreference='Stop'; $shell=New-Object -ComObject WScript.Shell; $paths=@($env:PUBLIC_LINK_DESKTOP,$env:PUBLIC_LINK_START,$env:PUBLIC_LINK_UNINSTALL); for($index=0;$index -lt 3;$index++){ $link=$shell.CreateShortcut($paths[$index]); $link.TargetPath=Join-Path $env:PUBLIC_LINK_TARGET $(if($index -eq 2){'Uninstall.exe'}else{'Free-Rebuild.exe'}); $link.Save() }`,{PUBLIC_LINK_DESKTOP:linkPaths[0],PUBLIC_LINK_START:linkPaths[1],PUBLIC_LINK_UNINSTALL:linkPaths[2],PUBLIC_LINK_TARGET:target});
  const context=vm.createContext({require,module:{exports:{}},__dirname:path.join(root,'scripts/installer'),__filename:path.join(root,'scripts/installer/manage.cjs'),process,console,Buffer});vm.runInContext(helper,context);
  const hash=value=>crypto.createHash('sha256').update(value).digest('hex'),before=linkPaths.map(file=>hash(fs.readFileSync(file))),quote=value=>"'"+value.replaceAll("'","''")+"'";let registryStubCalls=0;
  context.powershell=(script,scope,extra={})=>{
    if(script.includes('$saved=Get-Content')){registryStubCalls++;return {status:0,stdout:''};}
    const isolated=script.replaceAll("([Environment]::GetFolderPath('DesktopDirectory'))",quote(desktop)).replaceAll("([Environment]::GetFolderPath('Programs'))",quote(programs)).replace('$k=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($env:FREE_REBUILD_INSTALL_REGISTRY)','$k=$null').replace('$run=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($env:FREE_REBUILD_INSTALL_RUN_SUBKEY)','$run=$null');
    assert.ok(!isolated.includes('[Environment]::GetFolderPath'));assert.ok(!isolated.includes('[Microsoft.Win32.Registry]'),'隔离测试绝不执行真实注册表读写');
    return exec(isolated,{FREE_REBUILD_INSTALL_TARGET:scope,...extra});
  };
  const snapshot=context.systemSnapshot(target,transaction);assert.equal(snapshot.links.length,6);assert.equal(snapshot.links.filter(link=>link.exists).length,3);
  for(const link of snapshot.links){const relative=path.relative(directory,link.path);assert.ok(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative));}
  context.shortcuts(target,{remove:true,legacyOnly:true});assert.ok(linkPaths.every(file=>!fs.existsSync(file)),'必须实际移除私有目录中的旧品牌链接');
  context.restoreSystem(target,transaction,snapshot);assert.deepEqual(linkPaths.map(file=>hash(fs.readFileSync(file))),before);assert.equal(registryStubCalls,1);
});

test('Windows PowerShell 5按UTF8完整回读中文事务快照，旧ANSI读取可复现失败',()=>{
  const base=path.join(root,'output/tests');fs.mkdirSync(base,{recursive:true});const directory=fs.mkdtempSync(path.join(base,'branding-utf8-'));
  const snapshot={values:[{name:'DisplayName',value:'Free Rebuild 本地重建测试版',kind:'String'},{name:'Publisher',value:'Free Rebuild 本地重建项目',kind:'String'},{name:'InstallLocation',value:path.join(directory,'中文安装目录','Flyme'),kind:'String'}],registryExists:true,links:[{path:path.join(directory,'开始菜单','卸载 Flyme.lnk'),exists:true,backup:'link-0.lnk'}],startup:null};
  let captured='';const sentinel=new Error('capture-read-prefix-only'),context=vm.createContext({fs,path,UNINSTALL_REGISTRY:'unused',powershell:script=>{captured=script;throw sentinel;}});
  vm.runInContext(declaration('restoreSystem','transactionPath'),context);assert.throws(()=>context.restoreSystem(directory,directory,snapshot),error=>error===sentinel);
  const begin=captured.indexOf('$saved=Get-Content'),end=captured.indexOf('; $current=',begin);assert.ok(begin>=0&&end>begin);const prefix=captured.slice(begin,end);
  assert.match(prefix,/-Encoding UTF8/);assert.doesNotMatch(prefix,/Microsoft\.Win32\.Registry|CreateShortcut|SetValue|DeleteSubKeyTree/);
  const snapshotFile=path.join(directory,'system.json');assert.deepEqual(fs.readFileSync(snapshotFile),Buffer.from(JSON.stringify(snapshot),'utf8'));
  const execute=readPrefix=>spawnSync(path.join(process.env.SystemRoot||'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-Command',"[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $ErrorActionPreference='Stop'; "+readPrefix+"; @{version=$PSVersionTable.PSVersion.Major;codePage=[Text.Encoding]::Default.CodePage;snapshot=$saved}|ConvertTo-Json -Depth 8 -Compress"],{encoding:'utf8',windowsHide:true,timeout:10000,env:{...process.env,FREE_REBUILD_INSTALL_SNAPSHOT:snapshotFile}});
  const fixed=execute(prefix);assert.equal(fixed.status,0,fixed.stderr||fixed.error?.message);const actual=JSON.parse(fixed.stdout);assert.equal(actual.version,5);assert.deepEqual(actual.snapshot,snapshot);
  const legacy=execute(prefix.replace(' -Encoding UTF8',''));assert.equal(legacy.error,undefined);
  // A Windows user whose ANSI code page is already UTF-8 has no legacy decoding
  // failure; the explicit UTF-8 path must still preserve every field above.
  if(actual.codePage!==65001)assert.ok(legacy.status!==0||!require('node:util').isDeepStrictEqual(JSON.parse(legacy.stdout).snapshot,snapshot),'非UTF8 ANSI环境必须暴露旧读取的解析失败或数据损坏');
  fs.writeFileSync(path.join(directory,'results.json'),JSON.stringify({passed:true,realRegistryTouched:false,realShellLinksTouched:false,powerShellMajor:actual.version,ansiCodePage:actual.codePage,fixedStatus:fixed.status,legacyStatus:legacy.status,legacyStderr:legacy.stderr},null,2)+'\n');
});
