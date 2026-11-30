'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {createHash}=require('node:crypto');
const {readSignalRuntime}=require('../src/signal-runtime.cjs');
const root=path.resolve(__dirname,'..');
const sourceFiles=fs.readdirSync(path.join(root,'src'),{recursive:true}).filter(file=>/\.(?:cjs|js|html|css|wav)$/i.test(file)).map(file=>'src/'+file.replace(/\\/g,'/')).sort();
const sourceHashes=()=>Object.fromEntries(sourceFiles.map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const startingSourceHashes=sourceHashes();
function playwright() {
  try {return require('playwright');}catch {}
  const bundled=process.env.FREE_PLAYWRIGHT_PATH||'C:\\Users\\Administrator\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\node\\node_modules\\playwright';
  return require(bundled);
}
const {chromium,_electron}=playwright();
const outputBase=path.join(root,'output','playwright');
fs.mkdirSync(outputBase,{recursive:true});
const output=fs.mkdtempSync(path.join(outputBase,'desktop-run-'));
const profile=fs.mkdtempSync(path.join(output,'profile-'));
const checks=[],errors=[],requests=[],proxyRequests=[];
let appProcess,electronApp,browser,server,hostPage,startupLog='';
let translationFails=false,aiFails=false;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(callback,timeout=15000) {
  const end=Date.now()+timeout;let last;
  while (Date.now()<end) {try {const value=await callback();if (value) return value;}catch(error){last=error;}await wait(100);}
  throw last||new Error('等待超时');
}
async function main() {
  server=http.createServer((req,res)=>{
    let raw='';req.on('data',data=>raw+=data);
    req.on('end',()=>{
      res.setHeader('Content-Type','application/json');
      if (req.method==='POST') {
        const data=JSON.parse(raw);requests.push({url:req.url,data,auth:req.headers.authorization});
        const isTranslation=req.url==='/translate'||data.messages?.[0]?.role==='system';
        if (isTranslation) {
          if(translationFails) {res.statusCode=503;res.end('{}');}
          else {const text='本地测试译文：'+(data.q??data.messages.at(-1).content);res.end(JSON.stringify(req.url==='/translate'?{translatedText:text}:{choices:[{message:{content:text}}]}));}
        } else if(aiFails) {res.statusCode=503;res.end('{}');}
        else res.end(JSON.stringify({choices:[{message:{content:'本地测试 AI 回答'}}]}));
      } else {
        if(req.url==='/v1/models'){res.end(JSON.stringify({data:[{id:'fixture-translator'},{id:'local-fixture'}]}));return;}
        if (/^http:\/\/proxy-fixture\.invalid/.test(req.url)) {
          proxyRequests.push({url:req.url,auth:req.headers['proxy-authorization']});
          if (req.headers['proxy-authorization']!=='Basic '+Buffer.from('fixture-user:fixture-password').toString('base64')) {
            res.statusCode=407;res.setHeader('Proxy-Authenticate','Basic realm="FreeRebuildTest"');res.end('Proxy authentication required');return;
          }
        }
        if(req.url==='http://proxy-fixture.invalid/ip'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ip:'203.0.113.25',country:'Public fixture',cc:'US'}));return;}
        res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<title>隔离测试</title><h1>Browser isolation fixture</h1><input id="draft" aria-label="draft">');
      }
    });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const endpoint='http://127.0.0.1:'+server.address().port;
  const debugPort=await new Promise(resolve=>{const probe=http.createServer();probe.listen(0,'127.0.0.1',()=>{const port=probe.address().port;probe.close(()=>resolve(port));});});
  const env={...process.env,FREE_REBUILD_DATA_DIR:profile,FREE_REBUILD_DEBUG_PORT:String(debugPort)};
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.FREE_REBUILD_READONLY_INSPECTION;
  electronApp=await _electron.launch({executablePath:path.join(root,'runtime','electron.exe'),cwd:root,env});
  appProcess=electronApp.process();
  await electronApp.evaluate((_electron,origin)=>{const fetch=globalThis.fetch;globalThis.fetch=(url,options)=>{const target=new URL(String(url));if(target.origin===origin)return fetch(url,options);if(target.href==='https://api.openai.com/v1/models')return Promise.resolve(Response.json({data:[]}));throw Error('Desktop fixture rejects external API: '+target.origin);};},endpoint);
  await electronApp.evaluate(({net,dialog})=>{
    globalThis.__desktopProxyProbes=[];globalThis.__desktopProxyDialogs=[];
    const request=net.request.bind(net),show=dialog.showMessageBox.bind(dialog);
    net.request=options=>{if(options.url==='https://api.myip.com/'){globalThis.__desktopProxyProbes.push({memoryOnly:options.session.storagePath==null});return request({...options,url:'http://proxy-fixture.invalid/ip'});}return request(options);};
    dialog.showMessageBox=(parent,options)=>{if(options?.title==='代理检测成功'){globalThis.__desktopProxyDialogs.push({title:options.title,detail:options.detail});return Promise.resolve({response:0});}return show(parent,options);};
  });
  appProcess.stderr.on('data',data=>{startupLog+=data.toString();});
  browser=await until(async()=>{
    if (appProcess.exitCode!==null) throw new Error('应用提前退出：'+startupLog.slice(-3000));
    try {return await chromium.connectOverCDP('http://127.0.0.1:'+debugPort,{timeout:1000});}catch{return null;}
  },25000);
  const contexts=browser.contexts();
  const page=await until(()=>contexts.flatMap(c=>c.pages()).find(p=>p.url().endsWith('/renderer/index.html')));
  hostPage=page;
  async function setQuickbar(open) {if(await page.locator('#toggle-translation-quickbar').getAttribute('aria-expanded')!==String(open))await page.locator('#toggle-translation-quickbar').click();}
  async function currentMenuAction(selector) {
    const id=(await page.evaluate(()=>window.free.invoke('getState'))).selectedId;
    await page.locator(`[data-select-account="${id}"] .account-tab-name`).click({button:'right'});
    // The menu is populated after native capture/decode. An immediate isVisible
    // check confuses that pending work with a hidden submenu, and masks capture
    // errors behind a misleading timeout for #menu-local-more.
    await page.waitForFunction(()=>{const menu=document.querySelector('#account-context-menu'),toast=document.querySelector('#toast');return !menu.hidden&&menu.childElementCount>0||!contextMenu&&!toast.hidden&&toast.classList.contains('error');});
    if(!await page.locator('#account-context-menu').isVisible())throw Error('打开账号菜单失败：'+await page.locator('#toast').innerText());
    if(!await page.locator(selector).isVisible())await page.locator('#menu-local-more').click();
    await page.locator(selector).click();
  }
  async function setManualPanel(open) {if(await page.locator('#translation-panel').isVisible()===open)return;if(open)await currentMenuAction('#menu-manual-translation');else await page.locator('#translation-panel-close').click();}
  page.on('pageerror',error=>errors.push(error.message));
  await page.getByTestId('platform-demo').waitFor();
  // This suite deliberately starts with no translator to exercise that flow;
  // settings-defaults-ui.cjs separately verifies the first-run Google defaults.
  await page.evaluate(()=>window.free.invoke('saveSettings',{translation:{provider:'none'},historyTranslation:false,removeEndpoint:false}));
  await until(()=>page.evaluate(()=>state.settings.translation.provider==='none'&&!state.settings.historyTranslation&&!state.settings.removeEndpoint));
  assert.equal(await page.locator('[data-unavailable]').count(),0);
  assert.ok(!/刷新服务器|充值|会员|个人中心|套餐/.test(await page.locator('.header-tools').innerText()));
  assert.equal(await page.getByTestId('restart-app').getAttribute('data-window'),'restart');
  assert.ok(await page.locator('#setting-translation-provider option[value=google]').count());
  assert.equal(await page.locator('#page-settings .settings-card.workspace-tools-card#account-tools').count(),1,'全局设置保留原当前账号与工作区工具卡片');
  assert.equal(await page.locator('#page-workspace #toggle-translation-panel').count(),1,'独立翻译工具入口位于账号工作区');
  checks.push('移除原厂云端占位入口，保留原全局设置账号工具、Google与自定义API及独立工作区翻译入口');
  assert.equal(await page.getByTestId('platform-grid').locator('.platform-card').count(),23);
  const signalCard = page.getByTestId('platform-signal');
  assert.equal(await signalCard.getByRole('button', { name: '添加Signal账号' }).isDisabled(), !readSignalRuntime(root).available);
  assert.equal(await signalCard.getByRole('button', { name: '更新 Signal', exact: true }).isVisible(), true);
  assert.equal(await page.getByTestId('platform-line').getByRole('button').isDisabled(),true);
  await page.getByTestId('platform-search').fill('离线');
  assert.equal(await page.getByTestId('platform-grid').locator('.platform-card').count(),1);
  await page.getByTestId('platform-clear').click();
  assert.equal(await page.getByTestId('platform-grid').locator('.platform-card').count(),23);
  await page.screenshot({path:path.join(output,'home.png')});checks.push('应用中心真实渲染及平台目录');
  await page.getByTestId('platform-whatsapp').getByRole('button').click();
  await page.getByTestId('account-form').waitFor();
  assert.equal(await page.locator('#modal-title').innerText(),'新增 WhatsApp');
  assert.equal(await page.getByTestId('account-name').inputValue(),'WhatsApp');
  assert.equal(await page.locator('[name=fontSize]').inputValue(),'16');
  assert.equal(await page.locator('[name=fontColor]').inputValue(),'#18a058');
  assert.equal(await page.getByTestId('account-service').inputValue(),'尚未配置');
  for(const field of ['autoTranslation','prohibitChinese'])assert.equal(await page.locator(`[name=${field}]`).isChecked(),true,'新增账号默认开启 '+field);
  assert.equal(await page.locator('[name=group]').isEnabled(),true);
  assert.equal(await page.locator('[name=group]').isChecked(),false);
  const modalLayout=await page.locator('#modal').evaluate(el=>({width:el.getBoundingClientRect().width,fontSize:getComputedStyle(el.querySelector('.account-setting')).fontSize,button:el.querySelector('[data-testid=account-save]').getBoundingClientRect().toJSON(),row:[...el.querySelectorAll('.account-setting')].slice(0,6).map(e=>e.getBoundingClientRect().toJSON()),transform:getComputedStyle(el).transform}));
  assert.equal(modalLayout.width,1000);assert.equal(modalLayout.fontSize,'15px');assert.equal(modalLayout.button.width,256);assert.equal(modalLayout.button.height,48);
  assert.equal(modalLayout.row[0].y,modalLayout.row[1].y);assert.ok(modalLayout.row[1].x>modalLayout.row[0].x+400);assert.equal(modalLayout.transform,'none');
  await page.locator('#modal').screenshot({path:path.join(output,'account-whatsapp.png')});
  const originalViewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
  await page.setViewportSize({width:1080,height:680});
  const smallModal=await page.locator('#modal').evaluate(el=>({bounds:el.getBoundingClientRect().toJSON(),button:el.querySelector('[data-testid=account-save]').getBoundingClientRect().toJSON(),scrollWidth:el.scrollWidth,clientWidth:el.clientWidth}));
  assert.ok(smallModal.bounds.width<=1080&&smallModal.bounds.height<=632);
  assert.ok(smallModal.button.y>=0&&smallModal.button.bottom<=680);
  assert.equal(smallModal.scrollWidth,smallModal.clientWidth);
  await page.locator('[name=fontSize]').selectOption('18');
  await page.setViewportSize(originalViewport);
  await page.locator('#modal-close').click();
  checks.push('新增WhatsApp双列1000px弹窗、15px大号表单、原版字号颜色和256×48保存按钮');
  checks.push('小窗口下设置可滚动、保存按钮可见、没有横向溢出');
  async function addDemo(name) {
    await page.getByTestId('nav-home').click();
    await page.getByTestId('platform-demo').getByRole('button').click();
    await page.getByTestId('account-name').fill(name);
    for(const field of ['autoTranslation','prohibitChinese'])assert.equal(await page.locator(`[name=${field}]`).isChecked(),true);
    await page.getByTestId('account-auto-translation').check();
    await page.getByTestId('account-save').click();
    await until(()=>page.evaluate(name=>!document.querySelector('#modal').open&&document.querySelector('#browser-page-title').textContent===name,name));
    const saved=await page.evaluate(()=>window.free.invoke('getState')),account=saved.accounts.find(a=>a.id===saved.selectedId);
    for(const field of ['incoming','outgoing','prohibitChinese'])assert.equal(account.translation[field],true,'新建表单持久化 '+field);
    return saved.selectedId;
  }
  const accountA=await addDemo('离线账号 A');
  await page.locator('[data-add-tab]').click();
  assert.equal(await page.locator('#modal-title').innerText(),'新增 离线演示');
  assert.equal(await page.locator('#page-workspace').isVisible(),true);
  await page.locator('#modal-close').click();
  checks.push('工作区标签加号直接新增同平台账号，关闭不写入数据');
  await currentMenuAction('#menu-edit');await page.getByTestId('account-form').waitFor();
  for(const field of ['autoTranslation','prohibitChinese'])assert.equal(await page.locator(`[name=${field}]`).isChecked(),true,'已保存默认在编辑时回显');
  // The original-send fixture deliberately permits Chinese; new-account defaults were verified above.
  await page.getByTestId('account-prohibit-chinese').uncheck();await page.getByTestId('account-save').click();await until(()=>page.evaluate(()=>!document.querySelector('#modal').open));
  await currentMenuAction('#menu-edit');assert.equal(await page.getByTestId('account-prohibit-chinese').isChecked(),false);await page.locator('#modal-close').click();
  checks.push('新增账号三项默认开启并保存回显，已有账号显式关闭保持');
  let demoA=await until(()=>browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().endsWith('/demo.html')));
  await until(()=>page.evaluate(()=>currentView.chatStatus?.canCompose));
  await demoA.locator('#message').fill('只属于账号 A 的测试消息');await demoA.locator('#composer button').click();
  await page.getByTestId('chat-confirm-dialog').waitFor();
  await until(()=>page.locator('#modal-error').innerText().then(s=>s.includes('翻译服务')));
  assert.ok(!(await demoA.locator('#messages').innerText()).includes('只属于账号 A'));
  await page.getByTestId('chat-send-original').click();
  await until(()=>page.evaluate(()=>!document.querySelector('#modal').open));
  assert.ok((await demoA.locator('#messages').innerText()).includes('只属于账号 A'));
  const accountB=await addDemo('离线账号 B');
  const demoB=await until(()=>browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().endsWith('/demo.html')&&p!==demoA));
  assert.ok(!(await demoB.locator('#messages').innerText()).includes('只属于账号 A'));
  await demoB.evaluate(()=>localStorage.setItem('isolation-proof','B'));
  await page.locator(`[data-select-account="${accountA}"]`).click();
  await until(()=>page.evaluate(()=>window.free.invoke('getState')).then(s=>s.selectedId===accountA));
  assert.equal(await demoA.evaluate(()=>localStorage.getItem('isolation-proof')),null);
  assert.ok((await demoA.locator('#messages').innerText()).includes('只属于账号 A'));
  checks.push('两账号实际 WebContentsView 与 localStorage 隔离');
  await setQuickbar(true);
  await page.getByTestId('auto-translation-toggle').uncheck();
  await until(()=>page.evaluate(()=>!state.accounts.find(a=>a.id===state.selectedId).translation.outgoing));
  await demoA.locator('#message').fill('不配置API也能普通聊天');await demoA.locator('#message').press('Enter');
  await until(()=>demoA.locator('#messages').innerText().then(s=>s.includes('不配置API也能普通聊天')));
  assert.equal(await page.locator('#modal').evaluate(el=>el.open),false);
  assert.equal(requests.length,0);
  await page.getByTestId('auto-translation-toggle').check();
  await setQuickbar(false);
  checks.push('未配置API时，关闭翻译即可普通收发且不请求后台');
  await setManualPanel(true);
  await page.getByTestId('translate-input').fill('hello');await page.getByTestId('translate-run').click();
  await until(()=>page.locator('#translate-error').innerText().then(s=>s.includes('配置翻译服务')));
  checks.push('未配置翻译明确报错');
  await currentMenuAction('#menu-edit');await page.getByTestId('account-form').waitFor();
  await page.getByTestId('account-name').fill('离线账号 A 修改');await page.getByTestId('account-prohibit-chinese').check();await page.getByTestId('account-save').click();
  await until(()=>page.evaluate(()=>!document.querySelector('#modal').open));
  assert.equal((await page.evaluate(()=>window.free.invoke('getState'))).accounts.find(a=>a.id===accountA).translation.prohibitChinese,true);
  await currentMenuAction('#menu-edit');
  assert.equal(await page.getByTestId('account-prohibit-chinese').isChecked(),true);
  await page.getByTestId('account-prohibit-chinese').uncheck();await page.getByTestId('account-save').click();
  await until(()=>page.evaluate(()=>!document.querySelector('#modal').open));
  checks.push('禁止含汉字发送开关经真实表单保存与回显');
  checks.push('原生网页上方编辑模态、保存并恢复视图');
  await page.getByTestId('nav-workspace').click();
  await page.locator(`[data-select-account="${accountA}"] .account-tab-name`).click({button:'right'});await page.locator('#menu-suspend').click();
  await until(()=>page.evaluate(()=>window.free.invoke('getState')).then(s=>s.accounts.find(a=>a.id===s.selectedId)?.isOff===true));
  assert.equal((await page.evaluate(()=>window.free.invoke('getState'))).accounts.length,2);
  await page.locator(`[data-select-account="${accountA}"]`).click();
  await page.getByTestId('reopen-account').click();
  demoA=await until(()=>browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().endsWith('/demo.html')&&p!==demoB));
  assert.ok((await demoA.locator('#messages').innerText()).includes('只属于账号 A'));
  checks.push('关闭会话释放网页，重开保留数据');
  await currentMenuAction('#menu-web-tools');
  assert.equal(await page.locator('#page-settings').isVisible(),true);
  assert.equal(await page.locator('#page-settings #account-tools').isVisible(),true,'账号菜单进入原全局设置工作区工具卡片');
  await page.locator('#manage-groups').click();
  await page.locator('#group-add').click();await page.locator('#group-name').fill('桌面测试分组');
  await page.locator('#group-confirm').click();
  await until(()=>page.evaluate(()=>state.groups.some(group=>group.name==='桌面测试分组')));if(!await page.locator('#groups-list').isVisible())await page.locator('#manage-groups').click();
  await until(()=>page.locator('#groups-list').innerText().then(s=>s.includes('桌面测试分组')));
  await page.locator('#groups-done').click();
  await page.locator('#workspace-tools-back').click();
  assert.equal(await page.locator('#page-workspace').isVisible(),true);
  await currentMenuAction('#menu-diagnostics');
  assert.equal(await page.locator('#page-settings').isVisible(),true);
  assert.equal(await page.locator('#page-settings #chat-status').isVisible(),true,'适配检测保留在原全局设置工作区工具卡片');
  await page.locator('#workspace-tools-back').click();
  checks.push('原全局设置工作区工具与返回入口、真实界面创建分组、原卡片查看适配检测');
  await page.getByTestId('nav-home').click();
  await page.getByTestId('platform-custom').getByRole('button').click();
  await page.getByTestId('account-name').fill('代理测试账号');
  assert.equal(await page.getByTestId('account-url').isVisible(),true);
  await page.getByTestId('account-url').fill('http://proxy-fixture.invalid/chat');
  await page.getByTestId('proxy-enabled').check();
  await page.locator('[name=proxyProtocol]').selectOption('http');
  await page.locator('[name=proxyHost]').fill('127.0.0.1');
  await page.locator('[name=proxyPort]').fill(String(new URL(endpoint).port));
  await page.locator('[name=proxyUsername]').fill('fixture-user');
  await page.locator('[name=proxyPassword]').fill('fixture-password');
  await page.getByTestId('account-save').click();
  await until(()=>page.evaluate(()=>!document.querySelector('#modal').open));
  const probe=await electronApp.evaluate(()=>({requests:globalThis.__desktopProxyProbes,dialogs:globalThis.__desktopProxyDialogs}));
  assert.equal(probe.requests.length,1);assert.equal(probe.requests[0].memoryOnly,true);assert.equal(probe.dialogs.length,1);assert.match(probe.dialogs[0].detail,/203\.0\.113\.25/);
  const proxied=await until(()=>browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('http://proxy-fixture.invalid')));
  await proxied.locator('h1').waitFor();
  assert.ok(proxyRequests.some(r=>r.auth==='Basic '+Buffer.from('fixture-user:fixture-password').toString('base64')));
  assert.ok(!fs.readFileSync(path.join(profile,'state.json'),'utf8').includes('fixture-password'));
  checks.push('真实独立session的HTTP代理、407认证与密码加密');
  await page.getByTestId('nav-workspace').click();
  await page.locator(`[data-select-account="${accountA}"]`).click();
  await page.getByTestId('nav-replies').click();await page.getByTestId('add-reply').click();
  await page.getByTestId('reply-title').fill('测试问候');await page.getByTestId('reply-text').fill('<img src=x onerror=alert(1)> Hello');
  await page.getByTestId('reply-save').click();await until(()=>page.evaluate(()=>!document.querySelector('#modal').open));
  assert.ok((await page.getByTestId('reply-list').innerText()).includes('<img src=x'));
  assert.equal(await page.getByTestId('reply-list').locator('img').count(),0);
  checks.push('快捷回复保存、默认分组与文本转义');
  await page.getByTestId('nav-settings').click();
  const settingsBefore=(await page.evaluate(()=>window.free.invoke('getState'))).settings;
  assert.equal(await page.locator('#setting-message-notice,#setting-message-sound,#system-notification-card').count(),0);
  assert.equal(Object.hasOwn(settingsBefore,'messageNotice'),false);assert.equal(Object.hasOwn(settingsBefore,'messageSound'),false);
  assert.equal(await page.locator('#local-data-card').count(),1);
  checks.push('Flyme额外通知和提示音入口已退役，本地数据与平台未读独立保留');
  await page.locator('#setting-theme').selectOption('dark');
  await page.locator('#setting-translation-provider').selectOption('custom');
  await page.locator('#setting-translation-endpoint').fill(endpoint+'/v1');
  await page.locator('#setting-translation-model').selectOption('__custom__');await page.locator('#setting-translation-custom-model').fill('fixture-translator');
  await page.locator('#setting-ai-provider').selectOption('custom');
  await page.locator('#setting-ai-endpoint').fill(endpoint+'/v1');
  await page.locator('#setting-ai-model').selectOption('__custom__');await page.locator('#setting-ai-custom-model').fill('local-fixture');
  await page.locator('#setting-ai-key').fill('fixture-key');
  for(const kind of ['translation','ai']){await page.locator('#'+kind+'-test').click();await until(async()=>await page.locator('#'+kind+'-test').isEnabled()&&/^测试成功：/.test(await page.locator('#'+kind+'-test-result').innerText()));}
  await page.getByTestId('save-settings').click();
  await until(()=>page.evaluate(()=>document.documentElement.dataset.theme==='dark'&&!settingsDirty));
  await page.screenshot({path:path.join(output,'settings-dark.png')});
  const footerViewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
  for(const theme of ['dark','light']){
    await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
    for(const width of [1400,850]){
      await page.setViewportSize({width,height:950});
      const footer=page.locator('.settings-footer');await footer.scrollIntoViewIfNeeded();
      const card=await page.locator('#local-data-card').boundingBox(),bounds=await footer.boundingBox();
      assert.ok(card&&bounds);assert.ok(Math.abs(card.width-bounds.width)<2,'本地数据占满设置底栏');
      assert.equal(await page.locator('#export-config').isVisible(),true);assert.equal(await page.locator('#clear-translation-cache').isVisible(),true);
      assert.equal(await footer.evaluate(node=>node.scrollWidth<=node.clientWidth+1),true,'窄窗口没有横向溢出');
      await footer.screenshot({path:path.join(output,'local-data-'+theme+'-'+width+'.png')});
    }
  }
  await page.setViewportSize(footerViewport);await page.evaluate(()=>document.documentElement.dataset.theme='dark');
  checks.push('本地数据全宽显示，深浅主题与窄窗口操作正常');
  const stored=fs.readFileSync(path.join(profile,'state.json'),'utf8');assert.ok(!stored.includes('fixture-key'));
  const publicState=await page.evaluate(()=>window.free.invoke('getState'));assert.ok(publicState.settings.ai.hasApiKey);assert.equal(publicState.settings.ai.apiKeyEncrypted,undefined);
  checks.push('主题保存、Windows 密钥加密、IPC返回隐藏密钥');
  await page.getByTestId('nav-workspace').click();await page.getByTestId('translate-input').fill('hello');await page.getByTestId('translate-run').click();
  await until(()=>page.locator('#translate-result').innerText().then(s=>s==='本地测试译文：hello'));
  checks.push('桌面→主进程→本机 HTTP 翻译服务→界面');
  await setManualPanel(false);
  const layout=await page.locator('#guest-area').boundingBox();
  const windowWidth=await page.evaluate(()=>innerWidth);
  assert.ok(layout.width>windowWidth-100,'默认聊天区应占满窄栏以外宽度');
  assert.equal(await page.locator('.sidebar').evaluate(el=>Math.round(el.getBoundingClientRect().width)),56);
  assert.equal(await page.locator('.titlebar').evaluate(el=>Math.round(el.getBoundingClientRect().height)),30);
  checks.push('原图紧凑布局：56px图标栏、30px顶栏、聊天区默认全宽');
  await wait(180);
  const incomingRequestStart=requests.length;
  await demoA.evaluate(()=>{
    const node=document.createElement('div');node.className='message';node.textContent='New incoming public fixture';document.querySelector('#messages').append(node);
  });
  const incomingTranslation=demoA.locator('[data-free-translation] .hg-translate-res');
  await incomingTranslation.waitFor();
  assert.equal(await incomingTranslation.innerText(),'本地测试译文：New incoming public fixture');
  const incomingRequests=()=>requests.slice(incomingRequestStart).filter(request=>request.data?.messages?.[0]?.role==='system');
  assert.equal(incomingRequests().length,1);
  assert.equal(incomingRequests()[0].data.messages.at(-1).content,'New incoming public fixture','来信翻译请求只包含原消息正文');
  await demoA.locator('[data-free-translation] [aria-label="重新翻译"]').click({position:{x:8,y:10}});
  await until(()=>incomingRequests().length===2);
  await incomingTranslation.waitFor();
  assert.equal(await incomingTranslation.innerText(),'本地测试译文：New incoming public fixture');
  assert.equal(incomingRequests()[1].data.messages.at(-1).content,'New incoming public fixture','已有刷新/更多控件不混入重译请求');
  assert.ok(!requests.some(r=>r.data?.messages?.at(-1)?.content?.startsWith('Hello! Could you share')),'历史消息不应自动上传');
  checks.push('新来信与刷新经隔离preload/宿主服务显示纯译文，工具文字不进入请求，历史不上传');
  await demoA.locator('#message').fill('确认前不能发送');await demoA.locator('#message').press('Enter');
  await page.getByTestId('chat-send-confirm').waitFor();
  await until(()=>page.getByTestId('chat-send-confirm').isEnabled());
  assert.ok(!(await demoA.locator('#messages').innerText()).includes('确认前不能发送'));
  await page.getByTestId('chat-send-text').fill('User reviewed translation');
  await page.getByTestId('chat-send-confirm').click();
  await until(()=>page.evaluate(()=>!document.querySelector('#modal').open));
  assert.ok((await demoA.locator('#messages').innerText()).includes('User reviewed translation'));
  assert.ok(!(await demoA.locator('#messages').innerText()).includes('确认前不能发送'));
  checks.push('Enter拦截→译文可编辑确认→原站按钮提交，未确认原文不发送');
  await setQuickbar(true);await page.locator('#quick-prohibit-chinese').check();
  await until(()=>page.evaluate(()=>state.accounts.find(account=>account.id===state.selectedId).translation.prohibitChinese));
  const noHanOriginal='Rule，text！',noHanProcessed='Rule,text!',beforeRuleRequests=requests.length,beforeRuleSent=await demoA.locator('#messages .mine').count();
  await demoA.locator('#message').fill(noHanOriginal);await demoA.locator('#message').press('Enter');
  await page.getByTestId('chat-send-rule').waitFor();await until(()=>page.getByTestId('chat-send-confirm').isEnabled());
  assert.match(await page.getByTestId('chat-send-rule').innerText(),/无.*汉字|没有汉字/);assert.match(await page.getByTestId('chat-send-rule').innerText(),/跳过翻译接口/);
  assert.equal(await page.getByTestId('chat-send-text').inputValue(),noHanProcessed);assert.equal(requests.length,beforeRuleRequests);assert.equal(await demoA.locator('#messages .mine').count(),beforeRuleSent);
  await page.getByTestId('chat-send-cancel').click();await until(()=>page.locator('#modal').evaluate(el=>!el.open));assert.equal(await demoA.locator('#message').inputValue(),noHanOriginal);assert.equal(await demoA.locator('#messages .mine').count(),beforeRuleSent);
  await demoA.locator('#message').press('Enter');await page.getByTestId('chat-send-rule').waitFor();await until(()=>page.getByTestId('chat-send-confirm').isEnabled());
  await page.getByTestId('chat-send-text').fill('Edited 中文');await page.getByTestId('chat-send-confirm').click();
  await until(()=>page.locator('#modal-error').innerText().then(text=>text.includes('汉字')));assert.equal(await page.locator('#modal').evaluate(el=>el.open),true);assert.equal(await demoA.locator('#messages .mine').count(),beforeRuleSent);
  await page.getByTestId('chat-send-text').fill(noHanProcessed);await page.getByTestId('chat-send-confirm').click();await until(()=>page.locator('#modal').evaluate(el=>!el.open));await until(()=>demoA.locator('#messages .mine').count().then(count=>count===beforeRuleSent+1));
  assert.equal((await demoA.locator('#messages .mine').allTextContents()).filter(text=>text===noHanProcessed).length,1);assert.equal(requests.length,beforeRuleRequests);
  await page.locator('#quick-prohibit-chinese').uncheck();await until(()=>page.evaluate(()=>!state.accounts.find(account=>account.id===state.selectedId).translation.prohibitChinese));
  checks.push('中文源无汉字零API且显式显示原规则；取消保草稿，编辑含Han仍被阻止，确认后原站仅提交一次');
  await page.evaluate(()=>{window.desktopBlockedEvents=[];window.free.onChat(event=>{if(event.stage==='blocked')window.desktopBlockedEvents.push({accountId:event.accountId,code:event.code,hasRequestId:Object.hasOwn(event,'requestId')});});});
  const beforeBlockedRequests=requests.length,beforeBlockedSent=await demoA.locator('#messages .mine').count();
  await demoA.evaluate(()=>{document.body.removeAttribute('data-free-conversation');document.body.removeAttribute('data-free-conversation-type');});
  await until(()=>page.evaluate(()=>!currentView.conversationKey&&currentView.chatStatus?.reason));
  await demoA.locator('#message').fill('未知会话草稿');await demoA.locator('#message').press('Enter');
  await until(()=>page.evaluate(()=>window.desktopBlockedEvents.length===1));await page.getByTestId('chat-action-notice').waitFor();assert.match(await page.getByTestId('chat-action-notice').innerText(),/未可靠识别|可靠标识/);
  const blockedEvent=await page.evaluate(()=>window.desktopBlockedEvents[0]);assert.equal(blockedEvent.code,'unidentified-conversation');assert.equal(blockedEvent.hasRequestId,false);assert.equal(blockedEvent.accountId,accountA);assert.equal(await page.locator('#modal').evaluate(el=>el.open),false);assert.equal(await demoA.locator('#message').inputValue(),'未知会话草稿');
  await demoA.locator('#composer button').click();await until(()=>page.evaluate(()=>window.desktopBlockedEvents.length===2));
  assert.equal(await demoA.locator('#messages .mine').count(),beforeBlockedSent);assert.equal(requests.length,beforeBlockedRequests);assert.equal(await demoA.locator('#message').inputValue(),'未知会话草稿');
  const blockedGeometry=await page.getByTestId('chat-action-notice').boundingBox(),guestGeometry=await page.locator('#guest-area').boundingBox();assert.ok(blockedGeometry.height>0&&blockedGeometry.y+blockedGeometry.height<=guestGeometry.y+1,'发送失败提示必须位于网页区域上方而非被guest覆盖');
  await page.screenshot({path:path.join(output,'blocked-send-visible.png')});
  await demoA.evaluate(()=>{document.body.dataset.freeConversation='demo-local';document.body.dataset.freeConversationType='private';});await until(()=>page.evaluate(()=>currentView.conversationId==='demo-local'&&currentView.conversationType==='private'));await demoA.locator('#message').fill('');await setQuickbar(false);
  checks.push('无稳定标识时Enter和真实按钮均不直发，固定blocked事件在当前工作区显著显示且保留草稿/零API');
  translationFails=true;
  await setManualPanel(true);
  await page.getByTestId('translate-input').fill('Service failure fixture');await page.getByTestId('translate-run').click();
  await until(()=>page.locator('#translate-error').innerText().then(s=>s.includes('503')));
  await setManualPanel(false);
  await setQuickbar(true);await page.getByTestId('auto-translation-toggle').uncheck();
  const failedRequestCount=requests.length;
  await demoA.locator('#message').fill('API异常不影响普通聊天');await demoA.locator('#message').press('Enter');
  await until(()=>demoA.locator('#messages').innerText().then(s=>s.includes('API异常不影响普通聊天')));
  assert.equal(requests.length,failedRequestCount);
  assert.equal((await page.evaluate(()=>window.free.invoke('getState'))).quickReplies.length,1);
  translationFails=false;await page.getByTestId('auto-translation-toggle').check();await setQuickbar(false);
  checks.push('翻译API失效明确报错，关闭翻译后普通聊天及本地话术继续可用');
  await page.getByTestId('nav-ai').click();await page.getByTestId('ai-input').fill('Hello fixture');await page.getByTestId('ai-send').click();
  await until(()=>page.getByTestId('ai-messages').innerText().then(s=>s.includes('本地测试 AI 回答')));
  assert.equal((await page.evaluate(()=>window.free.invoke('getAIHistory'))).length,2);
  assert.equal(requests.find(r=>r.url==='/v1/chat/completions'&&r.data.messages?.[0]?.role==='user').auth,'Bearer fixture-key');
  checks.push('AI真实协议响应及对话持久化');
  aiFails=true;
  await page.getByTestId('ai-input').fill('AI failure fixture');await page.getByTestId('ai-send').click();
  await until(()=>page.locator('#ai-error').innerText().then(s=>s.includes('503')));
  assert.equal(await page.getByTestId('ai-input').inputValue(),'AI failure fixture');
  assert.equal((await page.evaluate(()=>window.free.invoke('getAIHistory'))).length,2);
  aiFails=false;
  checks.push('AI API失效保留输入与已有本地历史');
  // 真实网页中的任意脚本无法获得桌面 bridge。
  assert.deepEqual(await demoA.evaluate(()=>({node:typeof require,bridge:typeof window.free})),{node:'undefined',bridge:'undefined'});
  checks.push('第三方网页无 Node 和桌面 IPC 权限');
  // Exercise the real clear button and host/guest ACK path. The first guest
  // deliberately drops only this command; all fixture messages remain local.
  for(const [id,guest,label]of [[accountA,demoA,'A'],[accountB,demoB,'B']]){
    await page.evaluate(id=>free.invoke('saveAccount',{id,translation:{incoming:true,outgoing:false}}),id);
    await page.getByTestId('nav-workspace').click();await page.locator(`[data-select-account="${id}"]`).click();await until(()=>page.evaluate(id=>currentView?.accountId===id&&currentView.chatStatus?.canRead,id));await wait(350);
    await guest.evaluate(label=>{window.publicCacheClearAccount=label;const node=document.createElement('div');node.className='message';node.dataset.id='public-cache-clear';node.textContent='Public cache clear '+label;document.querySelector('#messages').append(node);document.querySelector('#message').value='Public retained draft '+label;},label);
    await guest.locator('[data-id="public-cache-clear"] + [data-free-translation] .hg-translate-res').waitFor();
  }
  const nativeSnapshot=guest=>guest.evaluate(()=>({draft:document.querySelector('#message').value,messages:[...document.querySelectorAll('#messages>.message')].map(node=>{const copy=node.cloneNode(true);copy.querySelectorAll('[data-free-translation]').forEach(owned=>owned.remove());return copy.textContent;}),storage:Object.fromEntries(Object.entries(localStorage))}));
  const cacheBeforeA=await nativeSnapshot(demoA),cacheBeforeB=await nativeSnapshot(demoB);
  await electronApp.evaluate(async({webContents})=>{
    for(const contents of webContents.getAllWebContents())if(contents.getURL().endsWith('/demo.html')&&await contents.executeJavaScript('window.publicCacheClearAccount')==='A'){
      globalThis.publicCacheClearStall={contents,send:contents.send};const send=contents.send;
      contents.send=function(channel,payload,...args){if(channel==='free:chat:command'&&payload?.action==='clear-translations')return;return send.call(this,channel,payload,...args);};return;
    }
    throw Error('Public cache-clear fixture target not found');
  });
  await page.getByTestId('nav-settings').click();await page.locator('#clear-translation-cache').click();await page.locator('#confirm-accept').click();
  await until(async()=>/本地翻译缓存已清空.*1个账号网页.*离线账号 A.*未确认/.test(await page.locator('#modal-error').innerText()),12000);
  assert.equal(await demoB.locator('[data-free-translation]').count(),0,'a stalled first account must not block the other account');
  assert.ok(await demoA.locator('[data-free-translation]').count()>0);assert.deepEqual(await nativeSnapshot(demoA),cacheBeforeA);assert.deepEqual(await nativeSnapshot(demoB),cacheBeforeB);
  await page.locator('#modal').screenshot({path:path.join(output,'cache-clear-partial.png')});
  checks.push('清缓存真实按钮：单网页8秒无回执时仍清其他网页，明确部分失败，保留消息和草稿');
  await electronApp.evaluate(()=>{const fixture=globalThis.publicCacheClearStall;fixture.contents.send=fixture.send;delete globalThis.publicCacheClearStall;});
  const cacheRetryRequests=requests.length;await page.locator('#confirm-accept').click();await until(()=>page.locator('#modal').evaluate(element=>!element.open));
  assert.match(await page.locator('#toast').innerText(),/翻译缓存已清空/);await wait(1100);
  for(const guest of[demoA,demoB])assert.equal(await guest.locator('[data-free-translation]').count(),0);
  assert.deepEqual(await nativeSnapshot(demoA),cacheBeforeA);assert.deepEqual(await nativeSnapshot(demoB),cacheBeforeB);assert.equal(requests.length,cacheRetryRequests,'clearing must not reupload history');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(profile,'translation-cache.json'),'utf8')),{});
  checks.push('清缓存显式重试成功：缓存落盘与所有页面译文清空，原消息/草稿/session保留，无历史重新上传');
  for(const target of ['settings','dialog']){
    await page.getByTestId('nav-workspace').click();await page.locator(`[data-select-account="${accountA}"]`).click();
    await page.evaluate(id=>free.invoke('saveAccount',{id,translation:{incoming:true,outgoing:true}}),accountA);
    await until(()=>page.evaluate(()=>currentView?.effectiveTranslation?.outgoing&&currentView.chatStatus?.canCompose));
    const draftText='公开导航验证 '+target,sentBefore=await demoA.locator('#messages .mine').count();await demoA.locator('#message').fill(draftText);await demoA.locator('#message').press('Enter');
    await page.getByTestId('chat-send-confirm').waitFor();await until(()=>page.getByTestId('chat-send-confirm').isEnabled());
    await electronApp.evaluate(async({webContents})=>{
      for(const contents of webContents.getAllWebContents())if(contents.getURL().endsWith('/demo.html')&&await contents.executeJavaScript('window.publicCacheClearAccount')==='A'){
        const send=contents.send,hold={contents,send,pending:null};globalThis.publicCancelHold=hold;
        contents.send=function(channel,payload,...args){if(channel==='free:chat:command'&&payload?.action==='cancel'){hold.pending={channel,payload,args};return;}return send.call(this,channel,payload,...args);};return;
      }throw Error('Public cancellation fixture target not found');
    });
    // Dispatch the actual desktop button handler beneath the existing dialog;
    // no physical focus routing or production account is used by this fixture.
    if(target==='settings')await page.getByTestId('nav-settings').evaluate(button=>button.click());
    else await page.locator('#clear-translation-cache').evaluate(button=>button.click());
    await until(()=>page.evaluate(target=>chatRequest===null&&(target==='settings'?currentPage==='settings'&&!modalActive:modalActive&&document.querySelector('#modal-title').textContent==='清空翻译缓存'),target),2500);
    assert.equal(await electronApp.evaluate(()=>!!globalThis.publicCancelHold.pending),true,'UI proceeds while the original guest cancellation is still held');
    assert.equal(await demoA.locator('#message').inputValue(),draftText);assert.equal(await demoA.locator('#messages .mine').count(),sentBefore);
    const serial=await page.evaluate(()=>modalSerial);
    await electronApp.evaluate(()=>{const hold=globalThis.publicCancelHold;hold.contents.send=hold.send;hold.send.call(hold.contents,hold.pending.channel,hold.pending.payload,...hold.pending.args);delete globalThis.publicCancelHold;});
    await wait(250);assert.equal(await page.evaluate(()=>chatRequest),null);assert.equal(await page.evaluate(()=>modalSerial),serial);
    if(target==='dialog'){assert.equal(await page.locator('#modal-title').innerText(),'清空翻译缓存');await page.locator('#modal-close').click();}
    checks.push(target==='settings'?'真实桌面导航不等待取消回执：原确认立即失效，设置页及时出现，迟到回包不拉回旧页面':'普通新弹窗不等待取消回执：保留原草稿、不发送，旧回包不关闭新弹窗');
  }
  await page.getByTestId('nav-settings').click();await page.locator('#setting-theme').selectOption('light');await page.getByTestId('save-settings').click();
  await page.getByTestId('nav-workspace').click();await wait(300);
  await page.screenshot({path:path.join(output,'workspace.png')});
  assert.deepEqual(errors,[]);
  await page.evaluate(()=>window.free.invoke('saveSettings',{clientCloseType:2}));
  assert.equal((await page.evaluate(()=>window.free.invoke('getState'))).settings.clientCloseType,2,'退出检查先显式选择原退出系统策略');
  await page.evaluate(()=>window.free.invoke('window',{command:'close'})).catch(()=>{});
  await until(()=>appProcess.exitCode!==null);
  assert.equal(appProcess.exitCode,0,'桌面应用应自然正常退出');
  checks.push('完整流程无渲染异常，正常退出');
  const finalSourceHashes=sourceHashes(),sourceChangedDuringRun=sourceFiles.filter(file=>finalSourceHashes[file]!==startingSourceHashes[file]);assert.deepEqual(sourceChangedDuringRun,[],'测试期间源码不得变化');
  fs.writeFileSync(path.join(output,'desktop-results.json'),JSON.stringify({passed:true,checks,profile,startingSourceHashes,sourceHashes:finalSourceHashes,sourceChangedDuringRun,exitCode:appProcess.exitCode,requests:requests.map(r=>({url:r.url})),screenshots:['home.png','settings-dark.png','workspace.png']},null,2));
  console.log(JSON.stringify({passed:true,checks,output},null,2));
}
main().catch(async error=>{console.error(error.stack);let debug;if(hostPage) {try {debug=await hostPage.evaluate(()=>({currentView,currentPage,modalActive,chatRequest,selectedId:state.selectedId}));await hostPage.screenshot({path:path.join(output,'desktop-failure.png')});}catch{}}fs.writeFileSync(path.join(output,'desktop-results.json'),JSON.stringify({passed:false,checks,error:error.message,errors,profile,debug,exitCode:appProcess?.exitCode,startupLog:startupLog.slice(-4000)},null,2));process.exitCode=1;}).finally(async()=>{
  if (browser) await browser.close().catch(()=>{});
  if (electronApp) await electronApp.close().catch(()=>{});
  if (appProcess&&appProcess.exitCode===null) appProcess.kill();
  if (server) await new Promise(resolve=>server.close(resolve));
});
