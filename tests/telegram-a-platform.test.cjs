'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {Store,PLATFORMS,assertAccountPlatformAvailable}=require('../src/core.cjs');
const root=path.resolve(__dirname,'..'),testRoot=path.join(root,'output/tests');fs.mkdirSync(testRoot,{recursive:true});
const renderer=fs.readFileSync(path.join(root,'src/renderer/app.js'),'utf8');
function block(source,start,end){const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a,start);return source.slice(a,b);}
function fixture(t){const directory=fs.mkdtempSync(path.join(testRoot,'telegram-a-platform-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));return {directory,store:new Store(path.join(directory,'state.json'))};}

test('新Telegram A账号默认官方/a/，展示改名不新增或改变内部平台ID',t=>{
  const {store}=fixture(t),platform=PLATFORMS.find(p=>p.id==='telegram-z');
  assert.equal(platform.name,'Telegram A（原 Z）');assert.equal(platform.url,'https://web.telegram.org/a/');
  assert.equal(PLATFORMS.filter(p=>p.id==='telegram-z').length,1);assert.equal(PLATFORMS.some(p=>p.id==='telegram-a'),false);
  store.saveAccount({platform:'telegram-z'});const account=store.state.accounts[0];
  assert.equal(account.platform,'telegram-z');assert.equal(account.name,'Telegram A（原 Z）');assert.equal(account.url,'https://web.telegram.org/a/');
  assert.equal(store.state.currentByPlatform['telegram-z'],account.id);assert.equal(store.state.currentPlatform,'telegram-z');
  assert.equal(assertAccountPlatformAvailable(account),platform);assert.equal(store.public().platforms.find(p=>p.id==='telegram-z').name,platform.name);
  assert.deepEqual(new Store(store.file).state.accounts,store.state.accounts);
});

function partitionReader(accounts){
  // Execute the actual createView prefix through session.fromPartition, without
  // creating Electron objects or executing the rest of the native application.
  const main=fs.readFileSync(path.join(root,'src/main.cjs'),'utf8');
  const prefix=block(main,'async function createView(id,creationScope) {',"  if(account.platform==='whatsapp'&&!ses.freeWhatsAppPreloads)");
  const context=vm.createContext({quitting:false,win:{isDestroyed:()=>false},accountById:id=>accounts.find(a=>a.id===id),PLATFORMS,assertAccountPlatformAvailable,views:new Map(),viewCreationErrors:new Map(),session:{fromPartition:value=>value}});
  vm.runInContext(prefix+'\nreturn ses;\n}\nglobalThis.partitionFor=createView;',context);return context.partitionFor;
}

test('旧Z配置加载及编辑保留账号ID、自定义名称、保存URL、导航和登录分区',async t=>{
  const {store,directory}=fixture(t);
  for(const [name,url]of [['Telegram Z','https://web.telegram.org/z'],['My Telegram Z 客服','https://web.telegram.org/z/?public=1#chat-42'],['Public A session','https://web.telegram.org/a/#chat-7']])store.saveAccount({platform:'telegram-z',name,url});
  const old=structuredClone(store.state),bytes=fs.readFileSync(store.file),partitionBefore=partitionReader(old.accounts);
  const sentinels=old.accounts.map(a=>{const dir=path.join(directory,'browser/Partitions','free-rebuild-'+a.id);fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,'public-login-sentinel');fs.writeFileSync(file,'public isolated session '+a.id);return file;});
  const restored=new Store(store.file);assert.deepEqual(fs.readFileSync(store.file),bytes,'Display metadata alone must not rewrite stored configuration');
  assert.deepEqual(restored.state.accounts,old.accounts);
  for(const key of ['selectedId','currentPlatform','currentByPlatform','platformOrder','horizontalOrder','verticalOrder','groupOrder'])assert.deepEqual(restored.state[key],old[key],key);
  for(const a of old.accounts)restored.saveAccount({id:a.id,muted:true});
  const reloaded=new Store(store.file),partitionAfter=partitionReader(reloaded.state.accounts);
  for(const a of old.accounts){const current=reloaded.state.accounts.find(x=>x.id===a.id);assert.deepEqual({id:current.id,platform:current.platform,name:current.name,url:current.url},{id:a.id,platform:a.platform,name:a.name,url:a.url});assert.equal(await partitionBefore(a.id),'persist:free-rebuild-'+a.id);assert.equal(await partitionAfter(a.id),await partitionBefore(a.id));}
  for(let i=0;i<sentinels.length;i++)assert.equal(fs.readFileSync(sentinels[i],'utf8'),'public isolated session '+old.accounts[i].id);
  reloaded.saveAccount({platform:'telegram-z',name:'User supplied new name',url:'https://web.telegram.org/z/#explicit'});
  assert.equal(reloaded.state.accounts.at(-1).name,'User supplied new name');assert.equal(reloaded.state.accounts.at(-1).url,'https://web.telegram.org/z/#explicit');
});

function uiHarness(state){
  const nodes=new Map(),captures=[];const node=id=>{if(!nodes.has(id))nodes.set(id,{value:'',innerHTML:'',textContent:'',hidden:false,classList:{toggle(){}},querySelectorAll:()=>[]});return nodes.get(id);};
  const context=vm.createContext({state,$:node,addedPlatformsOnly:false,ui:(strings,...values)=>strings.reduce((s,part,i)=>s+part+(values[i]??''),''),html:value=>value,t:value=>value,platformIcon:()=>'',renderChanged:()=>true,accountUnread:new Map(),currentPage:'workspace',activePlatformFamily:'telegram-z',toggleClass(){},groupsFor:()=>state.groups,options:()=>'',languageOptions:()=>'',providerOptions:()=>'',fontSizeOptions:()=>'',serviceProfileLabel:()=>'',URL,showModal:async(title,content)=>{captures.push({title,content});return false;}});
  for(const name of ['const escapeHTML =','const safeColor ='])vm.runInContext(renderer.split('\n').find(line=>line.startsWith(name)),context);
  vm.runInContext(block(renderer,'function getPlatform(id)','function languageLabel(')+block(renderer,'function renderSidebarApps()','function resetPlatformFilters()')+block(renderer,'function renderPlatforms()','function renderAccounts()')+block(renderer,'async function accountModal(','async function addWorkspaceAccount()'),context);
  return {context,nodes,captures,node};
}

test('应用卡片与侧栏显示Telegram A（原Z），入口和旧内部ID筛选不变',t=>{
  const {store}=fixture(t);store.saveAccount({platform:'telegram-z',name:'Public saved account'});const h=uiHarness(store.public());
  h.context.renderPlatforms();assert.match(h.node('#platform-grid').innerHTML,/<h3>Telegram A（原 Z）<\/h3>/);assert.match(h.node('#platform-grid').innerHTML,/data-add-platform="telegram-z" aria-label="添加Telegram A（原 Z）账号"/);
  h.context.renderSidebarApps();assert.match(h.node('#sidebar-apps').innerHTML,/data-platform-family="telegram-z"/);assert.match(h.node('#sidebar-apps').innerHTML,/sidebar-app-label">Telegram A（原 Z）<\/span>/);
  h.node('#platform-search').value='telegram-z';h.context.renderPlatforms();assert.match(h.node('#platform-grid').innerHTML,/Telegram A（原 Z）/);assert.equal(h.node('#platform-filter-count').textContent,'筛选结果 1 / '+PLATFORMS.length);
});

test('新账号表单默认A名称及/a/，旧账号编辑保留用户名称与/z/地址',async t=>{
  const {store}=fixture(t),empty=uiHarness(store.public());await empty.context.accountModal('telegram-z');
  assert.equal(empty.captures[0].title,'新增 Telegram A（原 Z）');assert.match(empty.captures[0].content,/name="name"[^>]*value="Telegram A（原 Z）"/);assert.match(empty.captures[0].content,/name="url"[^>]*value="https:\/\/web\.telegram\.org\/a\/"/);
  store.saveAccount({platform:'telegram-z',name:'My Telegram Z 客服',url:'https://web.telegram.org/z/#legacy'});const account=store.state.accounts[0],old=uiHarness(store.public());
  await old.context.accountModal('telegram-z',account.id);assert.equal(old.captures[0].title,'编辑 Telegram A（原 Z）');assert.match(old.captures[0].content,/name="name"[^>]*value="My Telegram Z 客服"/);assert.match(old.captures[0].content,/name="url"[^>]*value="https:\/\/web\.telegram\.org\/z\/#legacy"/);
  await old.context.accountModal('telegram-z');assert.match(old.captures[1].content,/name="name"[^>]*value="Telegram A（原 Z） 2"/);assert.match(old.captures[1].content,/name="url"[^>]*value="https:\/\/web\.telegram\.org\/a\/"/);
  assert.equal(store.state.accounts[0].name,'My Telegram Z 客服');assert.equal(store.state.accounts[0].url,'https://web.telegram.org/z/#legacy');
});
