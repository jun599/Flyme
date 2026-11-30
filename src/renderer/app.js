'use strict';

const localeMessages=Object.fromEntries(Object.entries(window.FreeLocaleData.messages).map(([locale,messages])=>[locale,{...messages,...window.FreeLocaleData.authoredMessages?.[locale]}]));
const localizer=window.FreeI18n.createI18n(localeMessages);
const t=(key,parameters)=>localizer.t(key,parameters);
const ui=localizer.ui;
const html=localizer.html;
let localeInitialized=false;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const safeColor = value => /^#[\da-f]{3,8}$/i.test(value || '') ? value : '#47beb9';
const languages = [['auto','自动检测'],['zh','中文'],['en','英语'],['es','西班牙语'],['pt','葡萄牙语'],['fr','法语'],['de','德语'],['it','意大利语'],['ru','俄语'],['ja','日语'],['ko','韩语'],['ar','阿拉伯语'],['hi','印地语'],['id','印度尼西亚语'],['ms','马来语'],['th','泰语'],['vi','越南语'],['tr','土耳其语'],['nl','荷兰语'],['pl','波兰语']];
const platformImages = new Set(['custom-app','facebook-business','facebook','google-chat','google-messages','google-voice','instagram','line-business','line','max','messenger','signal','skype','snapchat','telegram-k','telegram-z','tiktok','twitter','whatsapp-pure','whatsapp','zalo','zoom']);
const pageNames = {home:'应用中心',workspace:'账号工作区',replies:'快捷回复',ai:'AI 小助手',settings:'全局设置',about:'关于与说明'};
let state = {accounts:[],groups:[],quickReplies:[],platforms:[],settings:{translation:{},ai:{}},runtime:{},selectedId:null};
let currentPage = 'home';
// Capture navigation ownership before IPC; only the latest intent may commit its page.
let pageSerial = 0;
let modalActive = false;
let modalSerial = 0;
let accountGroupPrompt = null;
let menuSerial = 0;
let contextMenu = null;
let toastTimer;
let viewFrame;
let settingsDirty = false;
let settingsEditRevision = 0;
let autoLaunchTouched = false;
let addedPlatformsOnly = false;
let translationOutput = '';
let translationBusy = false;
let translationRevision = 0;
let translationServiceKey = null;
let toolLanguagesDirty = false;
let toolLanguageRevision = 0;
let toolLanguageWrite = Promise.resolve();
let aiHistory = [];
let aiLoaded = false;
let aiLoading = false;
let lastSelectedId = null;
let currentView = {};
const microphonePermissions=window.FreeMicrophonePermissions.create({invoke,getState:()=>state,getView:()=>currentView});
const serviceSettings=window.FreeServiceSettings.create({document,invoke,config:window.FreeServiceConfig,errorMessage,onEdit:()=>{settingsDirty=true;settingsEditRevision++;}});
let activePlatformFamily = 'all';
let quickbarExpanded = true;
let tabsExpanded = false;
let accountsCompressed = false;
let accountStructureKey='';
const renderSnapshots=new Map();
function renderChanged(key,value){const snapshot=JSON.stringify(value);if(renderSnapshots.get(key)===snapshot)return false;renderSnapshots.set(key,snapshot);return true;}
function toggleClass(element,name,value){if(element.classList.contains(name)!==value)element.classList.toggle(name,value);}
function setText(element,value){if(element.textContent!==String(value))element.textContent=value;}
function setAttribute(element,name,value){if(element.getAttribute(name)!==String(value))element.setAttribute(name,value);}
function accountPresentation(account){
  const status=(!account.isOff&&state.runtime?.accountStates?.[account.id])||window.FreeAccountStatus.resolveAccountStatus({isOff:account.isOff,viewExists:state.runtime?.openAccountIds?.includes(account.id)});
  const networkTransition=reconnectStates.has(status.state)||status.reasonCode==='network-load-failed';
  if(status.tone==='normal')readyAccountTabs.add(account.id);
  else if(!networkTransition)readyAccountTabs.delete(account.id);
  const keepReady=networkTransition&&readyAccountTabs.has(account.id);
  return window.FreeAccountStatus.presentAccountStatus(status,account.id===state.selectedId,keepReady);
}
const readyAccountTabs=new Set();
const reconnectStates=new Set(['offline','loading','unknown','confirming-login']);
function refreshAccountIndicators(accountIds){
  const accounts=new Map(state.accounts.map(account=>[account.id,account]));
  if(!accountIds)for(const id of readyAccountTabs)if(!accounts.has(id))readyAccountTabs.delete(id);
  const presentations=new Map();
  for(const id of accountIds||accounts.keys()){
    const account=accounts.get(id);
    if(account)presentations.set(id,accountPresentation(account));
    else readyAccountTabs.delete(id);
  }
  const list=$('#account-list');
  const items=accountIds ? [...accountIds].map(id=>list.querySelector(`[data-select-account="${CSS.escape(id)}"]`)).filter(Boolean) : list.querySelectorAll('[data-select-account]');
  for(const item of items){
    const account=accounts.get(item.dataset.selectAccount);if(!account)continue;
    const selected=account.id===state.selectedId,presentation=presentations.get(account.id);
    toggleClass(item,'active',selected);toggleClass(item,'selected-drag',selectedDragAccounts.has(account.id));
    for(const name of ['account-running','account-running-current','account-not-running'])toggleClass(item,name,name===presentation.className);
    setAttribute(item,'aria-current',selected);setAttribute(item,'data-account-status',presentation.state);
    setAttribute(item,'title',account.name+' · '+presentation.label+(account.isOff?'':' · 右键管理；Ctrl 点击多选拖动')+(state.runtime?.nativeUnread?.[account.id]?.state==='unavailable'?' · 未读同步暂不可用，不能据此认定没有未读':''));
    const count=account.isOff?0:accountUnread.has(account.id)?accountUnread.get(account.id):0;let badge=item.querySelector('.unread-badge');
    if(count===0){badge?.remove();continue;}
    if(!badge){badge=document.createElement('span');badge.className='unread-badge';item.insertBefore(badge,item.querySelector('[data-close-account],.closed-tab-actions'));}
    setText(badge,count===null?'?':count>99?'99+':count);const label=unreadDescription(account.id,count);setAttribute(badge,'title',label);setAttribute(badge,'aria-label',label);
  }
}
const pendingAccountIndicators=new Set();
let accountIndicatorsPending=false;
let sidebarUnreadChanged=false;
function scheduleAccountIndicators(id,unreadChanged){
  pendingAccountIndicators.add(id);
  sidebarUnreadChanged ||= unreadChanged;
  if(accountIndicatorsPending)return;
  accountIndicatorsPending=true;
  // A covered host can receive IPC while animation frames are suspended.
  // Coalesce this task's updates without waiting for the next paint.
  queueMicrotask(()=>{
    accountIndicatorsPending=false;
    const ids=[...pendingAccountIndicators],refreshSidebar=sidebarUnreadChanged;
    pendingAccountIndicators.clear();sidebarUnreadChanged=false;
    refreshAccountIndicators(ids);
    if(refreshSidebar)renderSidebarApps();
  });
}
const collapsedGroups = new Set();
const selectedDragAccounts = new Set();
const accountUnread = new Map();
let dragged = null;
let aiRequestId = null;
let aiStreamText = '';
let aiCancelled = false;
let smartReplyBusy = false;
let smartReplyResult = null;
const quickEdits = new Map();
const foldArrows = {"up":"<svg viewBox=\"0 0 10.828 10.011\" aria-hidden=\"true\"><path d=\"M.53 5.98a.48.48 0 0 0 .354-.146L5.48 1.238l4.464 4.464c.236.236.472.236.707 0 .236-.236.236-.471 0-.707L5.834.177c-.235-.236-.471-.236-.707 0l-4.95 4.95a.462.462 0 0 0-.109.545c.086.206.24.309.463.308Zm5.304-1.803c-.236-.236-.472-.236-.708 0l-4.95 4.95c-.235.235-.235.471 0 .707.237.236.472.236.708 0L5.48 5.238l4.464 4.464c.236.236.472.236.707 0 .236-.236.236-.471 0-.707L5.835 4.177Z\" fill=\"#ADADAD\" /></svg>","down":"<svg viewBox=\"0 0 10.828 10.011\" aria-hidden=\"true\"><path d=\"M.53 4.03a.48.48 0 0 1 .354.147L5.48 8.773l4.464-4.465c.236-.235.472-.235.707 0 .236.236.236.472 0 .707L5.834 9.833c-.235.236-.471.236-.707 0L.176 4.884a.462.462 0 0 1-.109-.545.462.462 0 0 1 .463-.309Zm5.304 1.803c-.236.237-.472.237-.708 0L.176.884C-.058.648-.058.413.177.177c.237-.236.472-.236.708 0L5.48 4.773 9.944.308c.236-.235.472-.235.707 0 .236.236.236.472 0 .707L5.835 5.833Z\" fill=\"#ADADAD\" /></svg>"};
const quickFields = {'outgoing-to':'outgoingTo','quick-to':'to','quick-provider':'provider','quick-model':'model','quick-font-size':'fontSize','quick-font-color':'fontColor'};
let chatRequest = null;
let blockedChatAction = null;
const systemTheme = matchMedia('(prefers-color-scheme: dark)');

function errorMessage(error) {
  return String(error?.message || error || '操作未完成').replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '').replace(/^Error: /, '');
}

function toast(message, error = false) {
  clearTimeout(toastTimer);
  const element = $('#toast');
  element.textContent = message;
  element.classList.toggle('error', error);
  element.hidden = false;
  toastTimer = setTimeout(() => { element.hidden = true; }, error ? 6500 : 3500);
}

async function invoke(action, payload) {
  if (!window.free?.invoke) throw new Error('本地主进程连接不可用，请通过应用启动工作台。');
  return window.free.invoke(action, payload);
}

async function mutate(action, payload, serial) {
  const result = await invoke(action, payload);
  if (result?.accounts && result?.settings && (serial === undefined || serial === pageSerial)) updateState(result);
  return result;
}

function run(callback) {
  return async event => {
    try { await callback(event); } catch (error) { toast(errorMessage(error), true); }
  };
}

function selectedAccount() { return state.accounts.find(account => account.id === state.selectedId); }
function getPlatform(id) { return state.platforms.find(platform => platform.id === id) || {id,name:id || '自定义应用',mark:'自',color:'#47beb9',url:''}; }
function usesNativeWindow(account = selectedAccount()) { return getPlatform(account?.platform).kind === 'native'; }
function languageLabel(value) { return languages.find(([code]) => code === value)?.[1] || value || '—'; }
function platformFamily(id) { return id; }
function isAIPanel() { return state.settings.helperStyle === 'panel' && !!selectedAccount(); }
function workspaceVisible() { return currentPage === 'workspace' || (currentPage === 'ai' && isAIPanel()); }
function groupsFor(platform) {
  const groups = state.groups.filter(group => !group.platform || group.platform === platform), ids = state.groupOrder?.[platform] || [];
  return [...ids.map(id=>groups.find(group=>group.id===id)).filter(Boolean),...groups.filter(group=>!ids.includes(group.id))];
}
function platformAccounts(platform, layout = state.settings.layout || 'horizontal') {
  const accounts = state.accounts.filter(account=>account.platform===platform), ids = state[layout === 'vertical' ? 'verticalOrder' : 'horizontalOrder']?.[platform] || [];
  return [...ids.map(id=>accounts.find(account=>account.id===id)).filter(Boolean),...accounts.filter(account=>!ids.includes(account.id))];
}
function visibleAccounts() {
  const platforms = activePlatformFamily === 'all' ? [...new Set([...(state.platformOrder || []),...state.accounts.map(account=>account.platform)])] : [activePlatformFamily];
  return platforms.flatMap(platform=>platformAccounts(platform));
}
function conversation() {
  const id = currentView.conversationId || '';
  const detected = currentView.conversationType || 'unknown';
  const manual = selectedAccount()?.chatSettings?.[id]?.kind;
  const kind = ['private','group','channel'].includes(detected) ? detected : ['private','group'].includes(manual) ? manual : 'unknown';
  return {id,key:id ? currentView.conversationKey || '' : '',kind};
}
function effectiveTranslation() {
  const account = selectedAccount(); if (!account) return {};
  const context = conversation();
  return FlymeTranslationPolicy.resolveTranslation(account.translation,account.chatSettings?.[context.id]?.translation,state.sharedStyles?.[account.platform]);
}
function providerOptions(value) { const entries = [['default','跟随全局服务'],['google','Google'],['openai','OpenAI API'],['gemini','Gemini API']]; if (value === 'libretranslate') entries.push(['libretranslate','LibreTranslate（已有配置）']); return options(entries,value || 'default'); }

function quickEditTarget() {
  const account = selectedAccount(), context = conversation(), scope = $('#translation-scope').value;
  const translation = scope === 'conversation' ? effectiveTranslation() : account?.translation || {};
  const service = state.settings.translation || {};
  const target = {accountId:account?.id || '',platform:account?.platform || '',scope,conversationId:context.id,conversationKey:context.key,kind:context.kind};
  return {...target,key:JSON.stringify([target.accountId,scope,context.id,context.key,translation.provider || 'default',service.provider,service.endpoint,service.model])};
}

function renderQuickField(id, value, markup) {
  const input = $('#'+id), target = quickEditTarget();
  let draft = quickEdits.get(id);
  if (!draft || draft.target.key !== target.key) {
    if (draft) { draft.cancelled = true; if (document.activeElement === input) input.blur(); }
    draft = {target,value:String(value),dirty:false,saving:false,revision:0};
    quickEdits.set(id,draft);
  } else if (draft.dirty || draft.saving || document.activeElement === input) return;
  if (markup !== undefined) input.innerHTML = markup;
  input.value = String(value); draft.value = input.value;
  input.removeAttribute('aria-invalid'); input.removeAttribute('title');
}

async function saveQuickField(id) {
  const draft = quickEdits.get(id), input = $('#'+id);
  if (!draft || draft.cancelled || !draft.dirty || draft.saving) return;
  if (draft.target.key !== quickEditTarget().key) { renderSelectedAccount(); return; }
  const {target} = draft, field = quickFields[id], revision = draft.revision;
  const value = field === 'fontSize' ? Number(draft.value) : draft.value.trim();
  draft.saving = true;
  let saved = false;
  try {
    const account = state.accounts.find(item => item.id === target.accountId);
    if (!account) throw new Error('开始编辑时的账号已不存在');
    if (['fontSize','fontColor'].includes(field)) {
      await mutate('saveSharedStyle',{accountId:target.accountId,[field]:value});
    } else if (target.scope === 'conversation') {
      if (!target.conversationId) throw new Error('开始编辑时的聊天对象没有稳定标识');
      await mutate('saveConversationTranslation',{accountId:target.accountId,conversationId:target.conversationId,kind:target.kind === 'channel' ? 'group' : target.kind,translation:{[field]:value}});
    } else await mutate('saveAccount',{id:account.id,translation:{[field]:value}});
    saved = true;
    if (quickEdits.get(id) === draft && draft.revision === revision) draft.dirty = false;
  } catch (error) {
    if (quickEdits.get(id) === draft) {
      input.setAttribute('aria-invalid','true');
      input.title = '保存失败，已保留输入；重新聚焦后离开可重试：' + errorMessage(error);
    }
    throw error;
  } finally {
    draft.saving = false;
    if (quickEdits.get(id) === draft && !draft.cancelled) {
      renderSelectedAccount();
      if (saved && draft.dirty && draft.revision !== revision && document.activeElement !== input) await saveQuickField(id);
    }
  }
}

function platformIcon(platform, extraClass = '') {
  let imageName = platform.id;
  if (imageName === 'custom') imageName = 'custom-app';
  if (imageName === 'telegram') imageName = 'telegram-z';
  const content = platformImages.has(imageName) ? ui`<img src="assets/${imageName}.png" alt="">` : escapeHTML(platform.mark || platform.name?.slice(0,1) || '▣');
  return ui`<span class="platform-icon ${extraClass}" style="--icon-color:${safeColor(platform.color)}">${content}</span>`;
}

function options(items, value) {
  return items.map(([id,name]) => ui`<option value="${escapeHTML(id)}"${id === value ? ' selected' : ''}>${escapeHTML(name)}</option>`).join('');
}

function languageOptions(value, allowAuto = true) {
  const list = languages.filter(([code]) => allowAuto || code !== 'auto');
  if (value && !list.some(([code]) => code === value)) list.push([value,value]);
  return options(list,value);
}

function fontSizeOptions(value) {
  const sizes = Array.from({length:20},(_,index)=>[String(index+10),`${index+10} px`]);
  if (Number(value) >= 30 && Number(value) <= 32) sizes.push([String(value),`${value} px（已保存）`]);
  return options(sizes,String(value));
}

function applyTheme() {
  const theme = state.settings.theme || 'light';
  document.documentElement.dataset.theme = theme === 'system' ? (systemTheme.matches ? 'dark' : 'light') : theme;
}

function displayUnreadCount(id) {
  const native=state.runtime?.nativeUnread?.[id];
  return native?.state==='ready' && Number.isSafeInteger(native.count) && native.count>=0 ? native.count : null;
}
function unreadDescription(id,count) {
  const native=state.runtime?.nativeUnread?.[id];
  if(count===null)return native?.state==='unavailable'?'未读同步暂不可用，不能据此认定没有未读':'未读同步中';
  if(native?.source==='signal-native')return 'Signal 未读消息 '+count+' 条';
  return native?.source==='telegram-native' ? 'Telegram 未读计数 '+count : 'WhatsApp 未读消息 '+count+' 条';
}
function updateNewMessageCount(id,count) {
  const previous=accountUnread.has(id)?accountUnread.get(id):0;
  const account=state.accounts.find(account=>account.id===id);
  if(!account || account.isOff || !['whatsapp','whatsapp-pure','telegram-k','telegram-z','signal'].includes(account.platform) || count===0)accountUnread.delete(id);
  else accountUnread.set(id,count);
  return previous!==(accountUnread.has(id)?accountUnread.get(id):0);
}

function updateState(nextState) {
  if(!localeInitialized){
    localizer.setLocale(nextState.settings.locale||'zh-CN');
    document.documentElement.lang=localizer.locale;
    // Exactly once, before account names, replies or API output enter this DOM.
    localizer.translateStatic(document.body);
    window.FreeUIIcons.decorate();
    window.FreeSidebar.initialize({translate:t,onLayout:()=>{closeContextMenu(false);scheduleView();}});
    localeInitialized=true;
  }
  if (contextMenu && (nextState.selectedId !== state.selectedId || contextMenu.kind==='account'&&!nextState.accounts.some(account=>account.id===contextMenu.id))) closeContextMenu(false);
  state = nextState;
  if(settingsDirty)serviceSettings.fill(state.settings,{preserveDraft:true});
  accountUnread.clear();
  for (const account of state.accounts) updateNewMessageCount(account.id,displayUnreadCount(account.id));
  if (activePlatformFamily !== 'all') activePlatformFamily = state.currentPlatform || 'all';
  if(renderChanged('theme',state.settings.theme))applyTheme();
  setText($('#account-count'),state.accounts.length);
  $('#account-count').title = `${state.accounts.length} 个账号`;
  $('#account-count').hidden = !state.accounts.length;
  setText($('#workspace-count'),state.accounts.length);
  setText($('#platform-count'),state.platforms.length);
  renderSidebarApps();
  if(renderChanged('platform-grid',[state.platforms,state.accounts.map(account=>[account.id,account.platform]),state.runtime?.signalUpdate]))renderPlatforms();
  renderAccounts();
  if(renderChanged('replies',state.quickReplies))renderReplies();
  if(renderChanged('services',[state.settings.translation,state.settings.ai]))renderServiceStatus();
  const nextTranslationServiceKey=JSON.stringify([state.settings.translation,state.settings.removeEndpoint]);
  if(translationServiceKey!==null&&translationServiceKey!==nextTranslationServiceKey)invalidateToolTranslation();
  translationServiceKey=nextTranslationServiceKey;
  renderToolLanguages();
  if (!settingsDirty&&renderChanged('settings',[state.settings,state.runtime?.windowPresentation?.error,state.runtime?.dataDir]))fillSettings();
  if(renderChanged('about',[state.runtime?.version,state.runtime?.electron,state.runtime?.chrome,state.runtime?.node]))renderAbout();
  if (blockedChatAction?.scope === 'status' && selectedAccount()?.isOff) blockedChatAction = null;
  if (lastSelectedId !== state.selectedId) {
    blockedChatAction = null;
    cancelPendingChat().catch(error => toast(errorMessage(error),true));
    lastSelectedId = state.selectedId;
    currentView = {};
    renderSnapshots.delete('selected-view');
    $('#view-error').hidden = true;
    const account = selectedAccount();
    $('#browser-address').textContent = account?.url || '尚未选择账号';
    $('#browser-page-title').textContent = account?.name || '账号工作区';
  }
  if(renderChanged('selected-state',[state.selectedId,selectedAccount(),getPlatform(selectedAccount()?.platform),state.groups,state.sharedStyles,state.settings,currentView,state.runtime?.readOnlyInspection,state.runtime?.translationCacheWarning]))renderSelectedAccount();
  microphonePermissions.refresh();
  refreshContextMenu();
  scheduleView();
}

function renderSidebarApps() {
  const platforms = [...new Set([...(state.platformOrder || []),...state.accounts.map(account => account.platform)])].filter(id => state.accounts.some(account => account.platform === id));
  const rail=$('#sidebar-apps'),unreadByPlatform=new Map();
  const markup = platforms.map(id => {
    const accounts = state.accounts.filter(account => account.platform === id), platform = getPlatform(id);
    const unread = accounts.reduce((sum,account) => sum + (account.isOff ? 0 : accountUnread.get(account.id) || 0),0);
    const pending=accounts.filter(account=>!account.isOff&&accountUnread.has(account.id)&&accountUnread.get(account.id)===null).length;
    unreadByPlatform.set(id,{count:unread,pending});
    return ui`<button draggable="true" class="sidebar-app" data-platform-family="${escapeHTML(id)}" title="${escapeHTML(t(platform.name))} · ${accounts.length} 个账号 · 拖动排序" aria-label="${escapeHTML(t(platform.name))}账号">${platformIcon(platform)}<span class="sidebar-app-label">${escapeHTML(t(platform.name))}</span></button>`;
  }).join('');
  if(renderChanged('sidebar-markup',markup))rail.innerHTML=markup;
  // Selection and unread updates must not replace the focused button.
  for(const button of rail.querySelectorAll('[data-platform-family]')){
    toggleClass(button,'active',currentPage==='workspace'&&activePlatformFamily===button.dataset.platformFamily);
    const unread=unreadByPlatform.get(button.dataset.platformFamily);let badge=button.querySelector('.unread-badge');
    if(!unread.count&&!unread.pending){badge?.remove();continue;}
    if(!badge){badge=document.createElement('small');badge.className='unread-badge';button.append(badge);}
    setText(badge,unread.pending?'?':Math.min(99,unread.count));
    const label=unread.pending?`未读同步未完成：${unread.pending} 个账号待同步，已同步账号合计 ${unread.count}`:`平台未读合计 ${unread.count}`;
    setAttribute(badge,'title',label);setAttribute(badge,'aria-label',label);
  }
}


function resetPlatformFilters() {
  addedPlatformsOnly = false;
  $('#platform-search').value = '';
  renderPlatforms();
}

function renderPlatforms() {
  const query = $('#platform-search').value.trim().toLowerCase();
  const platforms = state.platforms.filter(platform => (!query || `${platform.name} ${platform.id}`.toLowerCase().includes(query)) && (!addedPlatformsOnly || state.accounts.some(account => account.platform === platform.id)));
  $('#platform-filter-count').textContent = `筛选结果 ${platforms.length} / ${state.platforms.length}`;
  $('#platform-clear').hidden = !query && !addedPlatformsOnly;
  $('#all-platforms').classList.toggle('active',!addedPlatformsOnly);
  $('#added-platforms').classList.toggle('active',addedPlatformsOnly);
  const cards = list => list.map(platform => {
    const count = state.accounts.filter(account => account.platform === platform.id).length;
    const unavailable = platform.available === false;
    const kind = unavailable ? escapeHTML(platform.reason || '原生程序 / 扩展运行链尚未接入') : platform.kind === 'native' ? 'Signal Desktop · 独立会话' : platform.id === 'demo' ? '离线验证 · 非真实平台' : platform.id === 'custom' ? '添加 HTTPS 网页应用' : '自行登录 · 独立会话';
    return ui`<article class="platform-card${unavailable ? ' unavailable' : ''}" data-testid="platform-${escapeHTML(platform.id)}"><div class="platform-card-top">${platformIcon(platform)}<div><h3>${escapeHTML(t(platform.name))}</h3><div class="platform-kind">${kind}</div></div></div>${platform.id === 'signal' ? html('<button type="button" class="button signal-update-action" data-testid="update-signal" aria-live="polite">更新 Signal</button>') : ''}<div class="platform-card-footer"><span>${count ? `已添加 ${count} 个账号` : '尚未添加'}</span><button class="button" ${unavailable ? 'disabled title="此平台尚未接入"' : ''} data-add-platform="${escapeHTML(platform.id)}" aria-label="添加${escapeHTML(t(platform.name))}账号">＋ 添加</button></div></article>`;
  }).join('');
  const real = platforms.filter(platform => platform.id !== 'demo');
  const demo = platforms.filter(platform => platform.id === 'demo');
  $('#platform-grid').innerHTML = platforms.length ? `${real.length ? ui`<div class="platform-section"><h2 class="platform-section-heading">真实应用 <span>添加后自行扫码或登录</span></h2><div class="platform-section-grid">${cards(real)}</div></div>` : ''}${demo.length ? ui`<div class="platform-section demo-section"><h2 class="platform-section-heading">离线演示 <span>可选 · 仅用于验证操作流程</span></h2><div class="platform-section-grid">${cards(demo)}</div></div>` : ''}` : html('<div class="empty-state"><div class="empty-symbol">⌕</div><h3>没有找到应用</h3><p>清除筛选可返回全部应用。</p><button class="button secondary" data-reset-platforms>清除筛选</button></div>');
  renderSignalUpdate();
}

function renderSignalUpdate() {
  const button = $('[data-testid="update-signal"]');
  if (!button) return;
  const update = state.runtime?.signalUpdate;
  const labels = {checking:'检查中…', stopping:'等待账号退出', installing:'安装中…', reopening:'正在重开账号'};
  button.textContent = update?.phase === 'downloading' ? t('下载 {percent}%', { percent: update.percent }) : t(labels[update?.phase] || '更新 Signal');
  button.disabled = !update || update.busy;
  button.title = [update?.version && 'Signal ' + update.version, update?.message].filter(Boolean).join(' · ');
}

function renderAccounts() {
  const query = $('#account-search').value.trim().toLowerCase();
  const accounts = visibleAccounts().filter(account => !query || `${account.name} ${getPlatform(account.platform).name} ${state.groups.find(group => group.id === account.groupId)?.name || ''}`.toLowerCase().includes(query));
  const vertical = state.settings.layout === 'vertical';
  const workspace = $('#page-workspace');
  toggleClass(workspace,'layout-vertical',vertical);toggleClass(workspace,'tabs-expanded',tabsExpanded);toggleClass(workspace,'accounts-compressed',vertical && accountsCompressed);
  const expanded = vertical ? !accountsCompressed : tabsExpanded;
  if(renderChanged('account-fold',[expanded,visibleAccounts().length]))$('#account-fold').innerHTML = ui`<span>${expanded ? t('收起') : t('展开')} (${visibleAccounts().length})</span>${foldArrows[expanded ? 'up' : 'down']}`;
  setAttribute($('#account-fold'),'title',expanded ? '收起账号栏' : '展开账号栏');
  setAttribute($('#account-fold'),'aria-expanded',String(vertical ? !accountsCompressed : tabsExpanded));
  setText($('#workspace-count'),visibleAccounts().length);
  setText($('#active-platform-label'),activePlatformFamily === 'all' ? '全部账号' : t(getPlatform(activePlatformFamily).name));
  const structureKey=JSON.stringify([vertical,activePlatformFamily,query,accounts.map(account=>[account.id,account.name,account.platform,account.groupId,account.isOff]),state.groups,state.groupOrder,[...collapsedGroups]]);
  if(structureKey===accountStructureKey&&$('#account-list').querySelectorAll('[data-select-account]').length===accounts.length){refreshAccountIndicators();return;}
  accountStructureKey=structureKey;
  const tab = account => ui`<div draggable="true" class="account-item${account.id === state.selectedId ? ' active' : ''}${account.isOff ? ' is-off' : ''}${selectedDragAccounts.has(account.id) ? ' selected-drag' : ''}" role="button" tabindex="0" data-select-account="${escapeHTML(account.id)}" data-testid="account-${escapeHTML(account.id)}" aria-label="切换到${escapeHTML(account.name)}" aria-current="${account.id === state.selectedId}" title="${escapeHTML(account.name)} · ${account.isOff ? '会话已关闭' : '右键管理；Ctrl 点击多选拖动'}${state.runtime?.nativeUnread?.[account.id]?.state==='unavailable' ? ' · 未读同步暂不可用，不能据此认定没有未读' : ''}"><span class="account-tab-name">${escapeHTML(account.name)}</span>${account.isOff ? html('<span class="off-label">已关闭</span>') : ''}${account.isOff ? ui`<span class="closed-tab-actions"><button type="button" data-resume-account="${escapeHTML(account.id)}" aria-label="打开${escapeHTML(account.name)}会话" title="打开会话">▶ <span>打开会话</span></button><button type="button" data-close-account="${escapeHTML(account.id)}" aria-label="关闭${escapeHTML(account.name)}窗口" title="关闭窗口">× <span>关闭窗口</span></button></span>` : ui`<button class="account-close" data-close-account="${escapeHTML(account.id)}" aria-label="关闭${escapeHTML(account.name)}窗口" title="关闭窗口">${window.FreeUIIcons.icon('close')}</button>`}</div>`;
  let content = accounts.map(tab).join('');
  if (vertical) {
    const platforms = activePlatformFamily === 'all' ? [...new Set(accounts.map(account => account.platform))] : [activePlatformFamily];
    content = platforms.map(platform => groupsFor(platform).map(group => {
      const members = accounts.filter(account => account.platform === platform && account.groupId === group.id);
      if (query && !members.length) return '';
      const key = platform + ':' + group.id;
      return ui`<section class="account-group${collapsedGroups.has(key) ? ' collapsed' : ''}" data-group-id="${escapeHTML(group.id)}" data-group-platform="${escapeHTML(platform)}"><div class="account-group-heading" draggable="true" data-drag-group="${escapeHTML(group.id)}"><button class="group-toggle" data-toggle-group="${escapeHTML(key)}" aria-expanded="${!collapsedGroups.has(key)}">${collapsedGroups.has(key) ? '▸' : '▾'} ${activePlatformFamily === 'all' ? escapeHTML(getPlatform(platform).name) + ' · ' : ''}${escapeHTML(group.id==='default'?t('default'):group.name)}</button><span class="group-count">${members.length}</span><button class="icon-button group-add" data-group-add="${escapeHTML(group.id)}" data-group-platform="${escapeHTML(platform)}" aria-label="在${escapeHTML(group.id==='default'?t('default'):group.name)}新增账号">＋</button>${group.id === 'default' ? '' : ui`<button class="icon-button group-menu" data-group-menu="${escapeHTML(group.id)}" data-group-platform="${escapeHTML(platform)}" aria-label="管理${escapeHTML(group.id==='default'?t('default'):group.name)}分组">⋯</button>`}</div><div class="account-group-items">${members.map(tab).join('')}</div></section>`;
    }).join('')).join('');
  }
  $('#account-list').innerHTML = content + html('<button class="account-tab-add" data-add-tab data-testid="add-account" title="添加账号" aria-label="添加账号">')+window.FreeUIIcons.icon('plus')+'</button>';
  if (query && !accounts.length) $('#account-list').insertAdjacentHTML('afterbegin',html('<span class="account-tabs-empty">没有匹配的账号</span>'));
  refreshAccountIndicators();
}


function messageActivityNotice() {
  const account=selectedAccount();
  if(!account||account.isOff)return '';
  if(['telegram-k','telegram-z'].includes(account.platform)){
    const activity=currentView.telegramActivity;
    if(!activity||activity.state==='ready')return '';
    const reasons={'origin-unconfirmed':['网页来源无法确认','the page origin could not be confirmed'],'reader-unavailable':['页面载入后未检测到未读适配器','the unread adapter was not found after page initialization'],'module-not-declared':['当前 Telegram 网页尚未提供会话模块','the current Telegram page has not provided its conversation module'],'module-load-failed':['Telegram 原生模块加载失败，本页内重试无法恢复','the native Telegram module failed to load and cannot be retried in this document'],'context-contract-unavailable':['当前 Telegram 模块的聊天接口不匹配','the current Telegram module has an unsupported chat interface'],'event-contract-unavailable':['页面初始化后未检测到所需消息监听接口','the required message listener interface was not found after page initialization'],'native-metadata-unavailable':['原生消息元数据暂不可用','native message metadata is temporarily unavailable'],'native-unread-unavailable':['平台未读计数暂不可用','native unread counts are temporarily unavailable']};
    if(!Object.hasOwn(reasons,activity.reason))return '';
    const incompatible=['module-not-declared','context-contract-unavailable','event-contract-unavailable'].includes(activity.reason);
    if(state.settings?.locale==='en-US')return `Telegram unread synchronization is unavailable: ${reasons[activity.reason][1]}. Save any unsent draft, then refresh this account window to check again.${incompatible?' If this persists, this Telegram page version needs adapter support.':''} Messaging and translation have separate status indicators.`;
    return `Telegram 未读同步暂不可用：${reasons[activity.reason][0]}。请先保存未发送草稿，再刷新该账号窗口重新检测。${incompatible?'刷新后仍出现时，需要适配当前网页版本。':''}聊天与翻译请以各自状态为准。`;
  }
  return '';
}

function recoverChatIdentityNotice(view) {
  if(!blockedChatAction||blockedChatAction.accountId!==state.selectedId||view.accountId!==state.selectedId||!['unidentified-conversation','conversation-conflict','conversation-unavailable','context-loading'].includes(blockedChatAction.code))return;
  // Only a fresh complete report from this document proves recovery. Unread
  // deltas and old/other-page reports must not borrow the previous context.
  if(view.viewId!==currentView.viewId||view.navigationRevision!==currentView.navigationRevision||view.viewId===undefined||view.navigationRevision===undefined)return;
  if(!view.conversationId||!view.conversationKey||view.conversationId!==blockedChatAction.conversationId||view.conversationKey!==blockedChatAction.conversationKey||!['private','group','channel'].includes(view.conversationType)||view.reason!=='')return;
  blockedChatAction=null;
  renderChatActionNotice();
}

function renderChatActionNotice() {
  const element=$('#chat-action-notice'),text=$('#chat-action-notice-text'),retry=$('#telegram-arrival-recheck'),account=selectedAccount(),previous=text.textContent,wasHidden=element.hidden,wasRetryHidden=retry.hidden;
  let message='';
  if(account&&state.runtime.readOnlyInspection)message='只读结构检查：自动翻译、助手和桌面写操作已暂停；本次检查不输入或发送消息。';
  else message=[account&&blockedChatAction?.accountId===account.id?blockedChatAction.error:'',messageActivityNotice(),state.runtime?.translationCacheWarning].filter(Boolean).join(' ');
  text.textContent=message;element.hidden=!message;
  retry.hidden=!!state.runtime.readOnlyInspection||!['telegram-k','telegram-z'].includes(account?.platform)||!messageActivityNotice();
  retry.textContent=state.settings?.locale==='en-US'?'Check again':'重新检测';
  if(previous!==message||wasHidden!==element.hidden||wasRetryHidden!==retry.hidden)scheduleView();
}

async function recheckTelegramActivity() {
  const account=selectedAccount();
  if(!account||account.isOff||state.runtime.readOnlyInspection||!['telegram-k','telegram-z'].includes(account.platform)||!messageActivityNotice())return;
  const accountId=account.id,english=state.settings?.locale==='en-US';
  await confirmAction(english?'Recheck Telegram alerts':'重新检测 Telegram 新消息提醒',english?'This refreshes the current account page and may clear its unsent draft. Save your draft before continuing. No message will be sent.':'这会刷新当前账号页面，可能清除页面中未发送的草稿。请先保存草稿，再确认刷新；不会发送消息。',async({isCurrent,closeIfCurrent})=>{
    const current=selectedAccount();
    if(!isCurrent()||current?.id!==accountId||current.isOff||state.runtime.readOnlyInspection){closeIfCurrent();return;}
    await invoke('navigate',{accountId,command:'reload',requireOpen:true});
    closeIfCurrent();
  },{label:english?'Refresh and recheck':'刷新并重新检测'});
}

function renderAutoTranslationToggle(input, translation) {
  input.checked = !!(translation.incoming || translation.outgoing);
  input.setAttribute('aria-checked',String(input.checked));
}

function renderNativeAccount(account, native) {
  document.body.classList.toggle('native-account', native);
  $('.workspace-diagnostics').hidden = native;
  $('#account-tools .browser-toolbar').hidden = native;
  const microphone = $('#microphone-permissions');
  if (native) microphone.open = false;
  microphone.hidden = native;
  $('.workspace-smart-reply').hidden = native;
  $('#signal-account-tools').hidden = !native;
  $('#guest-loading-label').textContent = native ? '正在启动 Signal…' : '正在载入网页…';
  if (!native) return;
  const platform = getPlatform(account.platform);
  const signal = currentView.signal;
  const status = platform.available === false ? platform.reason : account.isOff ? '会话已关闭' :
    currentView.error || (signal?.status === 'ready' ? (signal.linked === null ? '正在确认 Signal 关联状态…' : signal.linked ? 'Signal 已关联，平台连接未验证' : '请在 Signal 中关联设备') :
      signal?.status === 'stopping' ? '正在关闭 Signal…' : currentView.loading || signal?.status === 'starting' ? '正在启动 Signal…' : 'Signal 会话尚未就绪');
  setText($('#signal-session-status'), status);
  $('#signal-restart').disabled = platform.available === false || account.isOff || !!currentView.loading;
}

function renderSelectedAccount() {
  renderChatActionNotice();
  renderTelegramLocalization();
  const account = selectedAccount(), translation = $('#translation-scope').value === 'conversation' ? effectiveTranslation() : {...account?.translation,...state.sharedStyles?.[account?.platform]};
  const native = usesNativeWindow(account);
  const context = conversation(), closed = !!account?.isOff, accountTranslationOn = !!(account?.translation?.incoming || account?.translation?.outgoing), accountChineseRequired = account?.translation?.prohibitChinese === true;
  renderNativeAccount(account,native);
  renderSmartReply();
  $('#workspace-empty').hidden = !!account && !closed;
  $('#workspace-empty h2').textContent = closed ? '该账号会话已关闭' : state.accounts.length ? '选择一个账号，继续对话' : '开启你的第一个对话';
  $('#workspace-empty p').textContent = closed ? '账号和登录会话保留在本机。重新打开后继续使用。' : '从账号栏选择账号，或前往应用中心添加应用。';
  $('#empty-add').textContent = closed ? '重新打开会话' : '添加应用';
  $('#empty-add').dataset.testid = closed ? 'reopen-account' : 'empty-add';
  $('#close-current-window').hidden = !closed;
  $('#workspace-tools-account').textContent = account ? `当前账号：${account.name}` : '选择账号后可查看适配并使用网页工具';
  $('#browser-zoom').textContent = `${Number(currentView.zoomLevel ?? account?.zoomLevel ?? 100)}%`;
  $('#translation-quickbar').hidden = !account || !quickbarExpanded;
  $('#toggle-translation-quickbar').setAttribute('aria-expanded',String(quickbarExpanded));
  $('#translation-scope option[value=conversation]').disabled = !context.id;
  if (!context.id && $('#translation-scope').value === 'conversation') { $('#translation-scope').value = 'account'; return renderSelectedAccount(); }
  $('#conversation-label').disabled = native || !context.id;
  $('#conversation-label').title = native ? '当前 Signal 会话' : '设置当前聊天对象类型';
  const conversationTitle = native && currentView.conversationTitle || context.id;
  $('#conversation-label').textContent = context.id ? `对象：${conversationTitle.slice(0,50)} · ${{private:'私聊',group:'群聊',channel:'频道',unknown:'类型未知'}[context.kind] || '类型未知'}` : '当前对象无稳定标识，仅可设置账号默认';
  $('#conversation-reset').hidden = $('#translation-scope').value !== 'conversation' || !account?.chatSettings?.[context.id];
  renderAutoTranslationToggle($('#auto-translation-toggle'),translation);
  renderQuickField('outgoing-to',translation.outgoingTo || 'en',languageOptions(translation.outgoingTo || 'en',false));
  renderQuickField('quick-to',translation.to || 'zh',languageOptions(translation.to || 'zh',false));
  renderQuickField('quick-provider',translation.provider || 'default',providerOptions(translation.provider));
  renderQuickField('quick-model',translation.model || ''); $('#quick-model').disabled = !account || !['openai','gemini'].includes(translation.provider==='default'?state.settings.translation?.provider:translation.provider);
  $('#quick-group').checked = !!translation.group; $('#quick-prohibit-chinese').checked = !!translation.prohibitChinese;
  renderQuickField('quick-font-size',String(translation.fontSize || 16),fontSizeOptions(translation.fontSize || 16));
  renderQuickField('quick-font-color',safeColor(translation.fontColor));
  const masterOffNote = '账号总开关已关闭；所有聊天仅显示原文，翻译区和入口隐藏，单独设置保留。';
  const effective = effectiveTranslation();
  const groupPaused = ['group','channel'].includes(context.kind) && !effective.group;
  const translationNote = !account ? '' : !accountTranslationOn ? masterOffNote : groupPaused ? '群组/频道翻译已关闭；当前会话仅显示原文。' : context.id ? `当前聊天自动翻译开关：${effective.incoming || effective.outgoing ? '已开启' : '已关闭'}；账号总开关已开启。` : '账号总开关已开启。';
  const chineseNote = !account ? '' : accountChineseRequired ? '禁止发汉字：账号强制开启，当前聊天不能关闭。' : effective.prohibitChinese ? '禁止发汉字：当前聊天已开启。' : '禁止发汉字：已关闭。';
  const nativeSendNote = native && effective.outgoing && !groupPaused ? '需要翻译时，Signal 会先把译文填入草稿，核对后再次发送。' : '';
  $('#quick-language').textContent = [translationNote,chineseNote,nativeSendNote].filter(Boolean).join(' ');
  $('#quick-language').title = '字号与颜色在同平台账号间共享；通道和语言按所选范围保存。群聊与频道按群翻译开关处理；无法识别来源的消息暂停自动翻译。';
  for (const id of ['auto-translation-toggle','outgoing-to','quick-to','quick-provider','quick-group','quick-prohibit-chinese','quick-font-size','quick-font-color']) $('#'+id).disabled = !account;
  $('#quick-group').disabled = !account || ($('#translation-scope').value === 'conversation' && !account.translation.group);
  $('#quick-group').title = $('#translation-scope').value === 'conversation' && !account?.translation.group ? '账号群组/频道翻译总开关已关闭，请先在“账号默认”范围开启；当前聊天偏好保留。' : '群聊和频道共同遵守账号总开关；当前聊天可进一步关闭。';
  $('#quick-prohibit-chinese').disabled = !account || ($('#translation-scope').value === 'conversation' && accountChineseRequired);
  $('#quick-prohibit-chinese').title = accountChineseRequired && $('#translation-scope').value === 'conversation' ? '账号禁止发汉字总开关已强制开启；请在“账号默认”范围关闭。' : '账号开启后所有聊天强制禁止发汉字；账号关闭时，当前聊天仍可单独开启。';
  $('#auto-translation-toggle').disabled = !account || ($('#translation-scope').value === 'conversation' && !accountTranslationOn);
  $('#auto-translation-toggle').title = !accountTranslationOn ? masterOffNote : $('#translation-scope').value === 'account' ? '账号总开关；关闭后所有聊天仅显示原文，翻译区和入口隐藏。' : '当前聊天的自动翻译偏好；账号总开关关闭时暂停生效。';
  if (!native) renderChatStatus();
  $('#current-account-edit').disabled = !account;
  $$('[data-navigate]').forEach(button => { button.disabled = native || !account || closed; });
  $('#browser-back').disabled = native || !account || closed || !currentView.canGoBack;
  $('#browser-forward').disabled = native || !account || closed || !currentView.canGoForward;
  $('#browser-reload').textContent = currentView.loading ? '×' : '↻'; $('#browser-reload').dataset.navigate = currentView.loading ? 'stop' : 'reload';
  if (closed) $('#guest-loading').hidden = true;
  refreshContextMenu();
}


function renderReplies() {
  const query = $('#reply-search').value.trim().toLowerCase();
  const replies = state.quickReplies.filter(reply => !query || `${reply.title} ${reply.text} ${reply.group}`.toLowerCase().includes(query));
  $('#reply-count').textContent = `${replies.length} 条回复`;
  $('#reply-list').innerHTML = replies.length ? replies.map(reply => ui`<article class="reply-card"><div class="reply-card-title"><h3>${escapeHTML(reply.title)}</h3>${reply.group ? ui`<span class="reply-group">${escapeHTML(reply.group)}</span>` : ''}</div><div class="reply-text">${escapeHTML(reply.text)}</div><div class="reply-card-actions"><button class="text-button" data-edit-reply="${escapeHTML(reply.id)}">编辑</button><button class="text-button" data-delete-reply="${escapeHTML(reply.id)}">删除</button><button class="button secondary" data-copy-reply="${escapeHTML(reply.id)}">复制</button><button class="button secondary" data-fill-reply="${escapeHTML(reply.id)}">插入当前草稿</button></div></article>`).join('') : ui`<div class="empty-state"><div class="empty-symbol">▤</div><h3>${query ? '没有找到匹配的回复' : '把常用的话，提前准备好'}</h3><p>${query ? '试试其他搜索词。' : '创建第一条快捷回复，点击即可复制到剪贴板。'}</p></div>`;
}

function serviceProfileLabel(service={}) { return service.provider==='gemini'?'Gemini 原生 API':window.FreeServiceConfig.profiles[window.FreeServiceConfig.inferProfile(service.endpoint)==='openai'?'openai':'custom'].label; }

function renderServiceStatus() {
  const translation = state.settings.translation || {};
  const names = {google:'Google 网页翻译 · 无密钥',openai:serviceProfileLabel(translation),gemini:'Gemini 原生 API',libretranslate:'LibreTranslate'};
  $('#translation-provider').textContent = names[translation.provider] ? `${names[translation.provider]}${['openai','gemini'].includes(translation.provider) && translation.model ? ` · ${translation.model}` : ''}` : '尚未配置翻译服务 · 点击设置';
  $('#ai-model-status').textContent = state.settings.ai?.endpoint ? `${serviceProfileLabel(state.settings.ai)} · ${state.settings.ai.model || '未设置模型'} · 对话保存在本机` : '请先在全局设置中配置 AI 服务';
}

function renderChatStatus() {
  const account = selectedAccount();
  const status = currentView.chatStatus;
  const summary = $('#chat-status-summary');
  const activityNotice=messageActivityNotice();
  $('#chat-status').dataset.activityState=(['telegram-k','telegram-z'].includes(account?.platform)?currentView.telegramActivity:currentView.waActivity)?.state||'unknown';
  if (!account) { $('#chat-status').textContent = '选择账号后检测聊天页面适配状态。'; summary.textContent = ''; return; }
  if (!status) { $('#chat-status').textContent = activityNotice||'正在检测聊天页面；请先登录并进入会话。'; summary.textContent = activityNotice?'未读同步暂不可用':'待检测'; return; }
  const label = value => value === true ? '可用' : value === false ? '不可用' : '待检测';
  const translatedCount = Number.isFinite(Number(status.translatedCount)) ? Number(status.translatedCount) : 0;
  const translation = effectiveTranslation();
  const providerReady = translation.provider === 'google' || (state.settings.translation?.provider && state.settings.translation.provider !== 'none');
  const reason = status.reason || (status.supported ? '以当前页面检测结果为准' : '当前页面尚未适配，可使用翻译工具');
  $('#chat-status').textContent = `适配支持：${label(status.supported)} · 接收识别：${label(status.canRead)} · 发送输入：${label(status.canCompose)} · 已翻译 ${translatedCount} 条。${reason}${!providerReady && (account.translation?.incoming || account.translation?.outgoing) ? ' 请先在设置中配置翻译服务，当前不会发起自动翻译。' : ''}`;
  const context = conversation();
  $('#chat-status').dataset.type = context.kind;
  if (context.kind === 'unknown' && !translation.group) $('#chat-status').textContent += ' 发送目标类型待确认；已识别消息按来源与有效配置处理。';
  $('#chat-status').dataset.supported = String(!!status.supported);
  $('#chat-status').dataset.canRead = String(!!status.canRead);
  $('#chat-status').dataset.canCompose = String(!!status.canCompose);
  summary.textContent = status.canRead || status.canCompose ? `已适配 · ${translatedCount}` : '查看适配';
  if(activityNotice){$('#chat-status').textContent+=' '+activityNotice;summary.textContent+=' · 未读同步暂不可用';}
  if(state.settings.voice?.enabled && currentView.voiceStatus?.reason === 'new-voice-unconfirmed') {
    $('#chat-status').textContent += ' 自动语音识别尚未就绪，可点击单条语音翻译；文字翻译不受此状态影响。';
    summary.textContent += ' · 语音可手动翻译';
  }
  if(state.settings.voice?.enabled && currentView.voiceStatus?.reason === 'voice-history-limit') {
    $('#chat-status').textContent += ' 本聊天本轮语音记录已达上限，请点击单条语音翻译，或重新打开此聊天恢复自动识别；文字翻译不受影响。';
    summary.textContent += ' · 语音可手动翻译';
  }
  summary.title = $('#chat-status').textContent;
}

function renderTelegramLocalization() {
  const element=$('#telegram-localization-status'),account=selectedAccount();
  let status='waiting',message='请选择 TG K版账号查看网页语言状态。';
  if(account?.platform!=='telegram-k') {
    status='unavailable';
    if(account)message='此功能仅支持 TG K版；当前账号不适用。';
  } else if(account.isOff)message='当前账号会话已关闭，重新打开后才能验证网页语言。';
  else {
    const report=currentView.accountId===account.id?currentView.telegramLocalization:null;
    const labels={waiting:'等待当前网页确认语言状态。',applying:'正在应用 Telegram 官方简体语言包…',ready:'当前网页已确认使用 Telegram 官方简体中文。',restoring:'正在恢复开启汉化前的网页语言…',off:'TG K版汉化已关闭。',manual:'检测到 Telegram 自身的语言选择或更新，已保留；关闭再开启可重新接管。',unavailable:'当前网页暂不支持汉化，尚未确认语言已应用。',error:'网页语言操作失败，尚未确认完成。'};
    status=report&&Object.hasOwn(labels,report.state)?report.state:'waiting';
    if(status==='ready'&&report.appliedLanguage!=='zh-hans')status='waiting';
    message=labels[status];
    if(typeof report?.appliedLanguage==='string'&&report.appliedLanguage)message+=' 当前语言：'+report.appliedLanguage.slice(0,80)+'。';
    if(typeof report?.baselineLanguage==='string'&&report.baselineLanguage)message+=' 基准语言：'+report.baselineLanguage.slice(0,80)+'。';
    if(report?.persisted===false)message+=' 尚未确认本地语言缓存保存。';
    if(typeof report?.reason==='string'&&report.reason)message+=' 原因：'+report.reason.slice(0,300)+'。';
  }
  element.dataset.state=status;
  setText(element,message);
}

function fillSettings(saved=false) {
  const settings = state.settings;
  $('#setting-locale').value=settings.locale||'zh-CN';
  $('#setting-auto-launch').checked=!!settings.autoLaunch;autoLaunchTouched=false;
  $('#setting-theme').value = settings.theme || 'light';
  $('#setting-layout').value = settings.layout || 'horizontal';
  $('#setting-helper-style').value = settings.helperStyle || 'panel';
  for (const [id,key] of [['setting-history','historyTranslation'],['setting-double-input','doubleInput'],['setting-confirm-send','confirmSend'],['setting-remove-endpoint','removeEndpoint'],['setting-start-minimized','startMinimized'],['setting-hardware-acceleration','hardwareAcceleration']]) $('#'+id).checked = settings[key] ?? ['confirmSend','hardwareAcceleration'].includes(key);
  $('#setting-history-manual').checked = !settings.historyTranslation;
  $('#setting-client-show-type').value=String(settings.clientShowType);
  const closeModes=[['1',t('最小化系统')],['2',t('退出系统')]];
  if(settings.legacyCloseToTray)closeModes.push(['legacy','隐藏到托盘（兼容旧配置）']);
  $('#setting-client-close-type').innerHTML=options(closeModes,settings.legacyCloseToTray?'legacy':String(settings.clientCloseType));
  $('#window-mode-legacy').hidden=!settings.legacyCloseToTray;
  const windowModeError=state.runtime?.windowPresentation?.error||'';
  $('#window-mode-warning').textContent=windowModeError;$('#window-mode-warning').hidden=!windowModeError;
  $('#setting-spellcheck').checked = !!settings.spellcheck;
  $('#setting-tg-chinese-on').checked = settings.tgChinese === true;
  $('#setting-tg-chinese-off').checked = settings.tgChinese !== true;
  serviceSettings.fill(settings,{saved});
  $('#data-directory').textContent = state.runtime?.dataDir || '—';
}

function renderAbout() {
  const runtime = state.runtime || {};
  $('#window-brand-title').textContent = `Flyme ${runtime.version || '—'}`;
  renderAppUpdate();
  $('#about-version').textContent = `版本 ${runtime.version || '—'}`;
  $('#runtime-details').innerHTML = [['Electron',runtime.electron],['Chromium',runtime.chrome],['Node.js',runtime.node]].map(([name,value]) => ui`<dt>${name}</dt><dd>${escapeHTML(value || '—')}</dd>`).join('');
}

async function runSignalUpdate() {
  const result = await invoke('updateSignal');
  toast(result.message);
}

function renderAppUpdate() {
  const update=state.runtime?.appUpdate||{},button=$('#restart-update');
  const labels={checking:'检查中…',downloading:'下载 {percent}%',preparing:'准备中…',installing:'安装中…',error:'重试更新'};
  const busy=['checking','downloading','preparing','installing'].includes(update.phase);
  button.textContent=t(labels[update.phase]||'重启更新',{percent:update.percent||0});
  button.disabled=!update.supported||busy;
  button.setAttribute('aria-busy',String(busy));
  button.title=update.message||t(update.supported?'检查并下载安装最新版，完成后自动重启':'请使用 Windows 安装版，开发和便携目录不支持重启更新');
  $('#app-update-status').textContent=update.phase==='downloading'?`${update.message} ${update.percent}%`:button.title;
}

function viewPayload() {
  const rect = $('#guest-area').getBoundingClientRect();
  const visible = workspaceVisible() && !!selectedAccount() && !selectedAccount().isOff && !modalActive && !contextMenu?.covered && !document.hidden && rect.width > 0 && rect.height > 0;
  return {visible,...(visible ? {bounds:{x:Math.round(rect.x),y:Math.round(rect.y),width:Math.max(1,Math.floor(rect.width)),height:Math.max(1,Math.floor(rect.height))}} : {}),...(contextMenu?.covered ? {menuAccountId:contextMenu.backgroundId} : {}),...(contextMenu?.covered&&contextMenu.backgroundURL ? {frameScope:{accountId:contextMenu.backgroundId,viewId:contextMenu.backgroundViewId,url:contextMenu.backgroundURL,navigationRevision:contextMenu.backgroundRevision}} : {})};
}

function syncView() {
  // Dispatch the latest visibility immediately. Main-process activation tickets
  // reject late views; a cold account must not block hiding it for a dialog.
  return invoke('showView',viewPayload());
}

function scheduleView() {
  cancelAnimationFrame(viewFrame);
  viewFrame = requestAnimationFrame(() => { syncView().catch(error => toast(errorMessage(error),true)); });
}

async function setPage(page, serial = ++pageSerial) {
  if (!pageNames[page] || serial !== pageSerial) return false;
  closeContextMenu(false);
  if (page !== currentPage) {
    // Local confirmation ownership ends immediately; navigating does not need
    // the old guest's cancellation acknowledgement. Errors remain reported.
    void cancelPendingChat();
    currentPage = page;
  }
  if (page === 'home') resetPlatformFilters();
  if (page !== 'workspace' && !(page === 'ai' && isAIPanel())) {
    currentPage = page;
    await syncView();
    if (serial !== pageSerial) return false;
  } else currentPage = page;
  const panel = page === 'ai' && isAIPanel();
  $('#page-workspace').classList.toggle('ai-docked',panel); $('#page-ai').classList.toggle('ai-panel',panel); $('#ai-close-panel').hidden = !panel;
  $$('.page').forEach(element => { const active = element.id === `page-${page}` || (panel && element.id === 'page-workspace'); element.classList.toggle('active',active); element.hidden = !active; });
  $$('[data-page]').forEach(button => { button.classList.toggle('active',button.dataset.page === page); });
  $('#window-context').textContent = t(pageNames[page]);
  renderSidebarApps();
  scheduleView();
  if (page === 'ai' && !aiLoaded) await loadAIHistory();
  return serial === pageSerial;
}

async function showModal(title, content, variant = '') {
  accountGroupPrompt?.close();
  closeContextMenu(false);
  void cancelPendingChat();
  const serial = ++modalSerial;
  modalActive = true;
  try { await syncView(); } catch (error) { if (serial === modalSerial) modalActive = false; throw error; }
  if (serial !== modalSerial) return false;
  $('#modal').classList.toggle('account-modal',variant === 'account');
  $('#modal').classList.toggle('close-window-modal',variant === 'close-window');
  $('#modal').classList.toggle('group-modal',variant === 'group');
  $('#modal').removeAttribute('aria-description');
  $('#modal').removeAttribute('aria-describedby');
  $('#modal-title').innerHTML = variant === 'close-window' ? ui`<svg class="close-info-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M11 10h2v7h-2zM11 6h2v2h-2z" fill="#fff"/></svg><span>${escapeHTML(title)}</span>` : escapeHTML(title);
  $('#modal-content').innerHTML = content;
  if (!$('#modal').open) $('#modal').showModal();
  $('input:not([type=checkbox]):not([type=hidden]),textarea,select,button', $('#modal-content'))?.focus();
  return true;
}

function finishModal() {
  accountGroupPrompt?.close();
  const proxyRequest=$('#account-form')?.dataset?.proxyCheckRequest;
  if(proxyRequest)invoke('cancelProxyCheck',{requestId:proxyRequest}).catch(()=>{});
  modalSerial++;
  $('#modal').close();
  $('#modal').classList.remove('account-modal','close-window-modal','group-modal');
  $('#modal').removeAttribute('data-testid');
  $('#modal').removeAttribute('aria-description');
  $('#modal').removeAttribute('aria-describedby');
  modalActive = false;
  scheduleView();
}

function closeModal() {
  if (chatRequest) return cancelPendingChat().catch(error => toast(errorMessage(error),true));
  finishModal();
}

async function cancelPendingChat() {
  if (!chatRequest) return;
  const request = chatRequest;
  chatRequest = null;
  finishModal();
  try { await invoke('confirmChatSend',{requestId:request.requestId,action:'cancel'}); }
  catch (error) { toast(`本次确认已关闭：${errorMessage(error)}`,true); }
}

function renderChatDialog() {
  const request = chatRequest;
  if (!request) return;
  const translating = request.stage === 'translating';
  const ready = request.stage === 'ready';
  const skippedTranslation=request.translationRule==='source-zh-no-han';
  $('#modal-title').textContent = `发送确认 · ${request.accountName || selectedAccount()?.name || '当前账号'}`;
  $('#modal-content').innerHTML = ui`<div class="modal-body chat-confirm-body"><p class="form-note">${escapeHTML(languageLabel(request.from))} → ${escapeHTML(languageLabel(request.to))} · 请核对接收人和内容，确认后才会发送。</p><label class="chat-confirm-label">原文<div class="chat-original" data-testid="chat-send-original-text">${escapeHTML(request.original)}</div></label><label class="chat-confirm-label" for="chat-send-text">译文${translating ? html('<span class="chat-translating"><i class="spinner"></i> 正在翻译…</span>') : ''}</label><textarea id="chat-send-text" data-testid="chat-send-text" maxlength="12000"${ready ? '' : ' disabled'} placeholder="${translating ? '译文准备好后可在此修改' : '翻译未完成，可取消或明确选择发送原文'}">${escapeHTML(ready ? request.text || '' : '')}</textarea><div id="modal-error" class="inline-error" role="alert"${request.error ? '' : ' hidden'}>${escapeHTML(request.error || '')}</div><p class="form-note">填入草稿只替换当前输入框；确认发送将提交译文。发送原文会明确跳过本次译文。</p></div><div class="modal-footer chat-confirm-footer"><button id="chat-send-original" data-testid="chat-send-original" class="text-button footer-start"${translating ? ' disabled' : ''}>发送原文</button><button id="chat-send-cancel" data-testid="chat-send-cancel" class="button secondary">取消</button><button id="chat-send-fill" data-testid="chat-send-fill" class="button secondary"${ready ? '' : ' disabled'}>填入草稿</button><button id="chat-send-confirm" data-testid="chat-send-confirm" class="button primary"${ready ? '' : ' disabled'}>确认发送</button></div>`;
  $('#chat-send-cancel').onclick = closeModal;
  if(skippedTranslation){const note=document.createElement('p');note.className='form-note';note.dataset.testid='chat-send-rule';note.textContent='中文源中没有汉字，按原规则跳过翻译接口，并规范中文标点。请核对处理后的文本再确认发送。';$('.chat-confirm-body').prepend(note);const label=$('label[for="chat-send-text"]');label.firstChild.textContent='规则处理后的文本';const progress=$('.chat-translating');if(progress)progress.textContent='正在按规则处理…';}
  for (const [id,action] of [['original','original'],['fill','fill'],['confirm','send']]) $(`#chat-send-${id}`).onclick = () => submitChatSend(action);
}

async function submitChatSend(action) {
  const request = chatRequest;
  if (!request || request.busy) return;
  if (!workspaceVisible() || state.selectedId !== request.accountId) { await cancelPendingChat(); toast('会话已切换，本次发送已取消。',true); return; }
  request.busy = true;
  const buttons = $$('button',$('#modal-content'));
  const disabledStates = buttons.map(button => button.disabled);
  buttons.forEach(button => { button.disabled = true; });
  try {
    const text = $('#chat-send-text').value;
    if (action !== 'original' && !text.trim()) throw new Error('译文不能为空。');
    const result = await invoke('confirmChatSend',{requestId:request.requestId,action,...(action === 'original' ? {} : {text})});
    if (!result?.ok) throw new Error('发送未完成，请检查当前聊天页面。');
    if (chatRequest?.requestId === request.requestId) { chatRequest = null; finishModal(); }
    toast(action === 'fill' ? '已填入草稿，请在聊天页面核对后发送' : '已提交到网页，请查看聊天记录');
  } catch (error) {
    if (chatRequest?.requestId === request.requestId) { request.busy = false; modalError(error); buttons.forEach((button,index) => { button.disabled = disabledStates[index]; }); }
    else toast(errorMessage(error),true);
  }
}

async function handleChatEvent(event) {
  if(event?.stage==='status-blocked'||event?.stage==='status-attempt'){
    const account=selectedAccount();
    if(!account||account.id!==event.accountId||account.isOff||!['whatsapp','whatsapp-pure'].includes(account.platform)||!workspaceVisible())return;
    if(event.stage==='status-attempt'){
      if(blockedChatAction?.accountId===account.id&&blockedChatAction.scope==='status'){blockedChatAction=null;renderChatActionNotice();}
    }else{
      blockedChatAction={accountId:account.id,scope:'status',code:event.code,error:event.error};
      renderChatActionNotice();toast(event.error,true);
    }
    return;
  }
  if (event?.stage === 'open-broadcast') {
    const account = selectedAccount();
    if (!account || account.id !== event.accountId || account.platform !== 'whatsapp' || account.isOff || !workspaceVisible()) return;
    if (modalActive) throw new Error('请先关闭当前对话框，再打开群发工具');
    await window.FreeMessageJobs.open({account,accounts:state.accounts,kind:'broadcast',invoke,showModal,escapeHTML,toast});
    return;
  }
  if(event?.inputMode==='auxiliary'||event?.stagedNative){
    if(event.accountId!==state.selectedId||!workspaceVisible())return;
    if(event.stage==='error')toast(event.error||'翻译未完成，原文已保留',true);
    else if(event.stage==='cancel-failed')toast(event.error||'无法确认取消结果，请核对网页聊天记录',true);
    return;
  }
  if(event?.stage==='caption-adapter-ready'){
    if(event.accountId!==state.selectedId||event.conversationKey!==currentView.conversationKey||event.conversationId!==currentView.conversationId||!workspaceVisible())return;
    if(blockedChatAction?.accountId===event.accountId&&blockedChatAction.conversationKey===event.conversationKey&&blockedChatAction.code===event.code){blockedChatAction=null;renderChatActionNotice();}
    return;
  }
  if(event?.stage==='caption-attempt'){
    if(event.accountId!==state.selectedId||event.conversationKey!==currentView.conversationKey||event.conversationId!==currentView.conversationId||!workspaceVisible())return;
    if(blockedChatAction?.accountId===event.accountId&&blockedChatAction.conversationKey===event.conversationKey&&blockedChatAction.code?.startsWith('caption-')){blockedChatAction=null;renderChatActionNotice();}
    return;
  }
  if(event?.stage==='blocked'){
    if(event.accountId!==state.selectedId||!workspaceVisible())return;
    if(event.code?.startsWith('caption-')&&(event.conversationKey!==currentView.conversationKey||event.conversationId!==currentView.conversationId))return;
    if((Object.hasOwn(event,'conversationKey')&&event.conversationKey!==(currentView.conversationKey??''))||(Object.hasOwn(event,'conversationId')&&event.conversationId!==(currentView.conversationId??'')))return;
    blockedChatAction={accountId:event.accountId,code:event.code,conversationId:event.conversationId,conversationKey:event.conversationKey,error:event.error||'本次未发送，草稿已保留，请检查当前会话的适配状态。'};
    renderChatActionNotice();toast(blockedChatAction.error,true);return;
  }
  if(event?.stage==='translating'&&event.accountId===state.selectedId){blockedChatAction=null;renderChatActionNotice();}
  if(event?.stage==='cancel-failed') {if(chatRequest?.requestId===event.requestId){chatRequest=null;finishModal();}toast(event.error||'无法确认取消结果，请核对网页聊天记录',true);return;}
  if (event?.automatic) {
    if (event.stage === 'translating') toast(event.translationRule==='source-zh-no-han'?'正在按无汉字规则处理并提交到当前网页…':'正在翻译并提交到当前网页…');
    else if (event.stage === 'sent') toast('已提交到网页，请查看聊天记录');
    else if (event.stage === 'error') toast(event.error || '自动翻译提交未完成，草稿已保留',true);
    return;
  }
  if (!event?.requestId) return;
  if (event.stage === 'cancelled') {
    if (chatRequest?.requestId === event.requestId) { chatRequest = null; finishModal(); }
    return;
  }
  if (event.stage !== 'translating') {
    if (!['ready','error'].includes(event.stage)) return;
    if (chatRequest?.requestId !== event.requestId || event.accountId !== chatRequest.accountId) return;
    if (event.stage === 'ready' && chatRequest.stage === 'ready') return;
    Object.assign(chatRequest,event);
    if ($('#modal').open) renderChatDialog();
    return;
  }
  if (chatRequest?.requestId === event.requestId) return;
  if (!workspaceVisible() || state.selectedId !== event.accountId || (modalActive && !chatRequest)) { await invoke('confirmChatSend',{requestId:event.requestId,action:'cancel'}); return; }
  if (chatRequest) cancelPendingChat();
  const request = {...event};
  chatRequest = request;
  modalActive = true;
  try { await syncView(); }
  catch (error) { await cancelPendingChat(); throw error; }
  if (chatRequest !== request || state.selectedId !== request.accountId || !workspaceVisible()) return;
  $('#modal').dataset.testid = 'chat-confirm-dialog';
  renderChatDialog();
  if (!$('#modal').open) $('#modal').showModal();
  $('#chat-send-cancel').focus();
}

function setTranslationPanel(open) {
  $('#translation-panel').hidden = !open;
  $('#toggle-translation-panel').setAttribute('aria-expanded',String(open));
  scheduleView();
}

async function showWorkspace(platform = 'all', serial = ++pageSerial) {
  if (serial !== pageSerial) return false;
  if (platform !== 'all') await mutate('selectPlatform',{platform},serial);
  if (serial !== pageSerial) return false;
  activePlatformFamily = platform; $('#account-search').value = '';
  renderAccounts(); return setPage('workspace',serial);
}


function modalError(error) {
  let target = $('#modal-error');
  if (!target) {
    target = document.createElement('div');
    target.id = 'modal-error';
    target.className = 'inline-error modal-alert';
    target.setAttribute('role','alert');
    $('.modal-body')?.append(target);
  }
  target.textContent = errorMessage(error);
  target.hidden = false;
}

async function submitModal(form, callback) {
  const owner = modalSerial;
  const isCurrent = () => owner === modalSerial && $('#modal').open && $('#'+form.id) === form;
  if (!isCurrent() || !form.reportValidity()) return;
  const closeIfCurrent = () => { if (!isCurrent()) return false; closeModal(); return true; };
  const buttons = $$('button',form);
  const disabled = buttons.map(button => button.disabled);
  buttons.forEach(button => { button.disabled = true; });
  try { await callback({isCurrent,closeIfCurrent}); }
  catch (error) { if (isCurrent()) modalError(error); }
  finally { if (isCurrent()) buttons.forEach((button,index) => { button.disabled = disabled[index]; }); }
}

async function confirmAction(title, message, onConfirm, {label = '确认',danger = false,variant = '',description = ''} = {}) {
  const token = crypto.randomUUID();
  const shown = await showModal(title,ui`<div class="modal-body"><p id="confirm-message" class="confirmation-text" title="${escapeHTML(description)}">${escapeHTML(message)}</p><div id="modal-error" class="inline-error" hidden></div></div><div class="modal-footer"><button id="confirm-cancel" data-confirm-token="${token}" class="button secondary">取消</button><button id="confirm-accept" data-confirm-token="${token}" class="button ${danger ? 'danger' : 'primary'}">${escapeHTML(label)}</button></div>`,variant);
  const accept = $('#confirm-accept'), cancel = $('#confirm-cancel');
  if (!shown || accept?.dataset.confirmToken !== token || cancel?.dataset.confirmToken !== token) return;
  const isCurrent = () => $('#modal').open && $('#confirm-accept') === accept && accept.dataset.confirmToken === token;
  const closeIfCurrent = () => { if (!isCurrent()) return false; closeModal(); return true; };
  $('#modal').setAttribute('aria-describedby','confirm-message');
  if (description) $('#modal').setAttribute('aria-description',description);
  cancel.onclick = closeIfCurrent;
  accept.onclick = async () => {
    if (!isCurrent() || accept.disabled) return;
    accept.disabled = true;
    try { await onConfirm({isCurrent,closeIfCurrent}); }
    catch (error) { if (isCurrent()) { modalError(error); accept.disabled = false; } }
  };
}


async function accountModal(platformId, accountId, groupId) {
  const account = state.accounts.find(item => item.id === accountId), platform = getPlatform(account?.platform || platformId || 'custom');
  if (platform.available === false) throw new Error(platform.reason || '此平台原生程序或扩展尚未接入');
  if (!account && state.accounts.filter(item => item.platform === platform.id).length >= 100) throw new Error('单平台最多添加 100 个账号');
  const translation = {...{incoming:!account,outgoing:!account,from:'auto',to:'zh',outgoingTo:'en',fontSize:16,fontColor:'#18a058',prohibitChinese:!account,provider:'default',model:'',group:false},...account?.translation,...state.sharedStyles?.[platform.id]};
  const selectors = account?.chatSelectors || {}, proxy = account?.proxy || {}, custom = ['custom','custom-app'].includes(platform.id);
  const native = platform.kind === 'native', legacyProxy = native && proxy.enabled;
  const proxyFields={protocol:'http',host:'',port:''};
  if(proxy.server)try{const url=new URL(proxy.server);proxyFields.protocol=url.protocol.slice(0,-1);proxyFields.host=url.hostname;proxyFields.port=url.port||(url.protocol==='https:'?'443':url.protocol==='http:'?'80':'');}catch{}
  const proxyProtocols=[['http','http'],['https','https'],['socks5','socks5']];
  if(proxyFields.protocol==='socks4')proxyProtocols.push(['socks4','socks4（已有配置）']);
  const savedUA=account?.userAgent||'',userAgentOptions=[['','默认'],[state.userAgents?.chrome||'','Chrome'],[state.userAgents?.firefox||'','Firefox']];
  if(savedUA&&!userAgentOptions.some(([value])=>value===savedUA))userAgentOptions.push([savedUA,'已保存的 UA']);
  const count = state.accounts.filter(item => item.platform === platform.id).length, name = account?.name || `${platform.name}${count ? ' ' + (count + 1) : ''}`;
  const field = (label,control,wide = false) => ui`<label class="account-setting${wide ? ' account-setting-wide' : ''}"><span>${label}</span>${control}</label>`;
  const toggle = (label,name,checked,hint = '',wide = false) => field(label,ui`<span class="account-switch-control"><input type="checkbox" role="switch" class="account-switch" name="${name}"${checked ? ' checked' : ''}>${hint}</span>`,wide);
  const translationFields = custom ? '' : `
    ${field('翻译服务',ui`<input data-testid="account-service" readonly value="${escapeHTML({google:'Google 网页翻译',openai:serviceProfileLabel(state.settings.translation),gemini:'Gemini 原生 API',libretranslate:'LibreTranslate'}[state.settings.translation?.provider] || '尚未配置')}" title="API 地址与凭据在全局设置中管理">`)}
    ${toggle(t('自动翻译'),'autoTranslation',translation.incoming || translation.outgoing)}
    ${field(t('对方语言'),ui`<select name="outgoingTo" data-testid="account-outgoing-to">${languageOptions(translation.outgoingTo,false)}</select>`)}
    ${field(t('我方语言'),ui`<select name="to" aria-label="我方语言">${languageOptions(translation.to,false)}</select>`)}
    ${field(t('翻译通道'),ui`<select name="provider" data-testid="account-channel">${providerOptions(translation.provider)}</select>`)}
    ${field('模型名称',ui`<input name="model" list="translation-models" value="${escapeHTML(translation.model)}" placeholder="使用全局模型">`)}
    ${toggle(t('群组翻译'),'group',translation.group,html('<small>含群聊与频道</small>'))}
    ${toggle('禁止发汉字','prohibitChinese',translation.prohibitChinese,html('<small title="账号总开关：开启后所有聊天强制禁止发汉字，当前聊天不能关闭；日语、韩语含汉字时也需关闭此项。">账号总开关，不受自动翻译和语言选择影响</small>'))}
    ${field(t('字号大小'),ui`<select name="fontSize">${fontSizeOptions(translation.fontSize)}</select>`)}
    ${field(t('字体颜色'),ui`<span class="account-color-control"><input name="fontColor" type="color" value="${safeColor(translation.fontColor)}"><span id="account-color-value">${escapeHTML(safeColor(translation.fontColor).toUpperCase())}</span></span>`)}`;
  if (!await showModal(account ? `编辑 ${platform.name}` : `新增 ${platform.name}`,ui`<form id="account-form" data-testid="account-form"><div class="modal-body account-settings-body"><div class="account-settings-grid">
    ${field(t('窗口名称'),ui`<input name="name" data-testid="account-name" maxlength="80" required value="${escapeHTML(name)}" autocomplete="off">`)}
    ${custom ? field(t('网页地址'),ui`<input name="url" data-testid="account-url" type="text" required value="${escapeHTML(account?.url || platform.url || '')}" placeholder="https://" spellcheck="false">`,true)+field('UA',ui`<select name="userAgent" data-testid="account-user-agent">${options(userAgentOptions,savedUA)}</select>`,true) : ''}
    ${translationFields}
    ${native ? legacyProxy ? toggle('关闭旧代理','disableLegacyProxy',false,html('<small>Signal 当前连接需要关闭旧代理。保存后保留已填写的服务器和凭据。</small>'),true) : '' : ui`
    ${toggle(t('独立IP代理'),'proxyEnabled',proxy.enabled)}
    <label id="proxy-protocol-field" class="account-setting"${proxy.enabled ? '' : ' hidden'}><span>协议</span><select name="proxyProtocol" data-testid="proxy-protocol">${options(proxyProtocols,proxyFields.protocol)}</select></label>
    <div id="proxy-fields" class="account-proxy-fields account-setting-wide"${proxy.enabled ? '' : ' hidden'}>
      ${field(t('主机地址'),ui`<input name="proxyHost" data-testid="proxy-host" maxlength="255" placeholder="例如 127.0.0.1" value="${escapeHTML(proxyFields.host)}" spellcheck="false">`)}
      ${field(t('端口'),ui`<input name="proxyPort" data-testid="proxy-port" inputmode="numeric" maxlength="5" placeholder="例如 8080" value="${escapeHTML(proxyFields.port)}">`)}
      ${field(t('IP账户'),ui`<input name="proxyUsername" maxlength="200" autocomplete="off" placeholder="如有填此处" value="${escapeHTML(proxy.username || '')}" spellcheck="false">`)}
      ${field(t('IP密码'),ui`<input name="proxyPassword" maxlength="2000" type="password" autocomplete="new-password" placeholder="${proxy.hasPassword ? '已保存，留空保留同址密码' : t('如有填此处')}">`)}
      <label class="account-proxy-parse account-setting-wide"><span class="sr-only">自动解析拆分</span><input name="proxyParse" data-testid="proxy-parse" maxlength="3000" autocomplete="off" spellcheck="false" placeholder="自动解析拆分 协议://主机:端口:账号:密码"></label><p id="proxy-parse-error" class="inline-error account-setting-wide" role="alert" hidden></p>
      <p class="form-note account-setting-wide">自动拆分不接受 IPv6 和含冒号的密码，请在独立字段填写。SOCKS5 支持账号密码；SOCKS4 不支持账号密码。修改代理后保存前检测连通性及出口 IP/国家（myip.com）；失败不会改用直连。</p><p id="account-proxy-check-status" class="form-note account-setting-wide" role="status" aria-live="polite"></p>
    </div>`}</div>
    <details class="account-advanced account-local-settings"${custom ? ' open' : ''}><summary>更多本地设置</summary><div class="form-grid"><label>账号分组<select name="groupId" data-testid="account-group">${options(groupsFor(platform.id).map(group => [group.id,group.name]),account?.groupId || groupId || 'default')}</select></label>${native ? '' : ui`<label class="checkbox-field"><input name="muted" type="checkbox"${account?.muted ? ' checked' : ''}>静音此账号</label>`}${!custom && !native ? ui`<label class="span-two">应用地址<input name="url" data-testid="account-url" type="url" required value="${escapeHTML(account?.url || platform.url || '')}"${platform.id === 'demo' ? ' readonly' : ''}></label>` : ''}<label>标记颜色<input name="color" type="color" value="${safeColor(account?.color || platform.color)}"></label></div></details>
    ${custom ? ui`<details class="account-advanced"><summary>自定义网页 · 高级适配设置</summary><p class="form-note">选择器仅在匹配成功时提供文本识别和草稿填入。未知会话类型下自动翻译按群翻译规则暂停。</p><div class="form-grid"><label class="span-two">接收消息选择器<input name="selectorIncoming" data-testid="account-selector-incoming" maxlength="1000" value="${escapeHTML(selectors.incoming || '')}"></label><label class="span-two">输入框选择器<input name="selectorComposer" data-testid="account-selector-composer" maxlength="1000" value="${escapeHTML(selectors.composer || '')}"></label><label class="span-two">发送按钮选择器<input name="selectorSend" data-testid="account-selector-send" maxlength="1000" value="${escapeHTML(selectors.send || '')}"></label></div></details>` : ''}
    <p class="account-service-note">API 地址与凭据在全局设置管理；通道和模型可按账号或聊天对象选择。字号和颜色在同平台共享。类型未知且群翻译关闭时，自动翻译暂停。</p><div id="modal-error" class="inline-error" role="alert" hidden></div></div><div class="modal-footer"><button class="button primary" type="submit" data-testid="account-save">保存</button></div></form>`,'account')) return;
  const form = $('#account-form'), fields = form.elements;
  if (legacyProxy) fields.disableLegacyProxy.dataset.testid = 'signal-disable-legacy-proxy';
  let groupConfirmed = translation.group === true;
  if (!custom) {
    fields.autoTranslation.dataset.testid = 'account-auto-translation';
    fields.autoTranslation.setAttribute('role','checkbox');
    fields.autoTranslation.setAttribute('aria-label',t('自动翻译'));
    renderAutoTranslationToggle(fields.autoTranslation,translation);
    fields.autoTranslation.onchange = () => {
      renderAutoTranslationToggle(fields.autoTranslation,{incoming:fields.autoTranslation.checked,outgoing:fields.autoTranslation.checked});
    };
    fields.prohibitChinese.dataset.testid = 'account-prohibit-chinese'; fields.group.dataset.testid = 'account-group-translation';
    fields.fontColor.oninput = () => { $('#account-color-value').textContent = fields.fontColor.value.toUpperCase(); };
    fields.group.onchange = run(async () => {
      groupConfirmed = false;
      if (!fields.group.checked) return;
      fields.group.checked = false;
      const owner = modalSerial;
      const confirmed = await confirmAccountGroupEnable();
      if (owner !== modalSerial || !form.isConnected || $('#account-form') !== form) return;
      fields.group.checked = groupConfirmed = confirmed;
    });
    fields.provider.onchange = () => { fields.model.disabled = fields.provider.value === 'google'; }; fields.provider.onchange();
  }
  let parseProxy, proxyServer;
  if (!native) {
  fields.proxyEnabled.dataset.testid = 'proxy-enabled';
  fields.proxyEnabled.onchange = () => { $('#proxy-fields').hidden = !fields.proxyEnabled.checked; $('#proxy-protocol-field').hidden = !fields.proxyEnabled.checked; fields.proxyHost.required = fields.proxyEnabled.checked; fields.proxyPort.required = fields.proxyEnabled.checked; }; fields.proxyEnabled.onchange();
  let proxyParseRevision=0,proxyParseTimer;
  const parseError=$('#proxy-parse-error');
  parseProxy=async()=>{
    clearTimeout(proxyParseTimer);const value=fields.proxyParse.value,revision=++proxyParseRevision;
    if(!value){parseError.hidden=true;return;}
    const operation=invoke('parseProxyInput',{value});
    try{
      const parsed=await operation;
      if(!form.isConnected||revision!==proxyParseRevision||fields.proxyParse.value!==value)return;
      fields.proxyProtocol.value=parsed.protocol;fields.proxyHost.value=parsed.host;fields.proxyPort.value=parsed.port;fields.proxyUsername.value=parsed.username;fields.proxyPassword.value=parsed.password;parseError.hidden=true;
    }catch(error){if(form.isConnected&&revision===proxyParseRevision&&fields.proxyParse.value===value){parseError.textContent=errorMessage(error);parseError.hidden=false;}throw error;}
  };
  fields.proxyParse.oninput=()=>{clearTimeout(proxyParseTimer);proxyParseRevision++;proxyParseTimer=setTimeout(()=>parseProxy().catch(()=>{}),150);};
  fields.proxyParse.onchange=()=>parseProxy().catch(()=>{});
  for(const field of ['proxyProtocol','proxyHost','proxyPort','proxyUsername','proxyPassword'])fields[field].addEventListener('input',()=>{proxyParseRevision++;clearTimeout(proxyParseTimer);fields.proxyParse.value='';parseError.hidden=true;});
  proxyServer=()=>{
    const protocol=fields.proxyProtocol.value,host=fields.proxyHost.value.trim(),port=fields.proxyPort.value.trim();
    if(protocol===proxyFields.protocol&&host===proxyFields.host&&port===proxyFields.port)return proxy.server||'';
    if(!host&&!port)return '';
    if(!host||/[\s/?#@\\]/.test(host)||!/^[0-9]{1,5}$/.test(port)||Number(port)<1||Number(port)>65535)throw new Error('代理主机或端口无效');
    const address=host.includes(':')&&!host.startsWith('[')?'['+host+']':host;
    return protocol+'://'+address+':'+port;
  };
  }
  form.onsubmit = event => { event.preventDefault(); submitModal(form,async () => {
    const serial = ++pageSerial, owner = modalSerial;
    if(legacyProxy && !fields.disableLegacyProxy.checked) {
      fields.disableLegacyProxy.focus();
      throw new Error('请确认关闭旧代理后再保存');
    }
    if(!native && fields.proxyEnabled.checked && fields.proxyParse.value)await parseProxy();
    if(!form.isConnected||$('#account-form')!==form||!$('#modal').open)return;
    const payload = {
      ...(account ? {id:account.id} : {}), platform:platform.id, name:fields.name.value.trim(),
      groupId:fields.groupId.value, color:fields.color.value,
      translation:custom ? translation : {...translation,incoming:fields.autoTranslation.checked,outgoing:fields.autoTranslation.checked,from:'auto',to:fields.to.value,outgoingTo:fields.outgoingTo.value,fontSize:Number(fields.fontSize.value),fontColor:fields.fontColor.value,prohibitChinese:fields.prohibitChinese.checked,group:fields.group.checked,provider:fields.provider.value,model:fields.model.value.trim()}
    };
    if (native) {
      if (legacyProxy) payload.proxy = {enabled:false};
    } else {
      Object.assign(payload, {
        url:fields.url.value.trim(), ...(custom ? {userAgent:fields.userAgent.value} : {}), muted:fields.muted.checked,
        chatSelectors:custom ? {incoming:fields.selectorIncoming.value.trim(),composer:fields.selectorComposer.value.trim(),send:fields.selectorSend.value.trim()} : selectors,
        proxy:{enabled:fields.proxyEnabled.checked,server:proxyServer(),username:fields.proxyUsername.value,password:fields.proxyPassword.value}
      });
    }
    if (payload.translation.group && !groupConfirmed) throw new Error('请先确认开启群组与频道翻译');
    const changedProxy=!native&&payload.proxy.enabled&&(!proxy.enabled||payload.proxy.server!==proxy.server||payload.proxy.username!==(proxy.username||'')||!!payload.proxy.password);
    if(changedProxy){
      const requestId=crypto.randomUUID(),snapshot=JSON.stringify([...new FormData(form).entries()]),status=$('#account-proxy-check-status');
      form.dataset.proxyCheckRequest=requestId;status.textContent='正在检测代理连通性与出口 IP…';
      try{
        const result=await invoke('checkProxyAvailable',{...(account?{accountId:account.id}:{}),proxy:payload.proxy,requestId});
        if(!form.isConnected||owner!==modalSerial||$('#account-form')!==form||!$('#modal').open)return;
        if(snapshot!==JSON.stringify([...new FormData(form).entries()]))throw new Error('检测期间表单内容已变化，请核对后重新保存');
        if(result?.ok!==true&&result?.continueSaving!==true){status.textContent='已取消保存，代理配置尚未修改';return;}
        status.textContent=result.ok?`出口 IP：${result.ip} · ${result.country} (${result.countryCode})`:'检测未通过，已明确选择继续保存当前代理';
      }finally{if(form.dataset.proxyCheckRequest===requestId)delete form.dataset.proxyCheckRequest;}
    }
    if(!form.isConnected||owner!==modalSerial||$('#account-form')!==form||!$('#modal').open)return;
    await save();
    async function save() {
      const oldIds = new Set(state.accounts.map(item => item.id));
      const savedState = await mutate('saveAccount',payload,serial);
      if (!custom) await mutate('saveSharedStyle',{platform:platform.id,fontSize:payload.translation.fontSize,fontColor:payload.translation.fontColor},serial);
      const savedAccounts = savedState?.accounts || state.accounts;
      const saved = account ? savedAccounts.find(item => item.id === account.id) : savedAccounts.find(item => !oldIds.has(item.id));
      if (saved && serial === pageSerial) await mutate('selectAccount',{id:saved.id},serial); if (owner === modalSerial) closeModal(); await showWorkspace(platform.id,serial); toast(account ? '账号配置已保存' : '账号已添加，请自行登录');
    }
  }); };
}


async function addWorkspaceAccount() {
  const account = selectedAccount();
  const platform = account && (activePlatformFamily === 'all' || platformFamily(account.platform) === activePlatformFamily) ? getPlatform(account.platform) : state.platforms.find(item => platformFamily(item.id) === activePlatformFamily);
  return platform ? accountModal(platform.id) : setPage('home');
}

function positionContextPanel(panel, x, y) {
  panel.hidden = false;
  const box = panel.getBoundingClientRect();
  panel.style.left = Math.max(4,Math.min(x,innerWidth-box.width-4)) + 'px';
  panel.style.top = Math.max(4,Math.min(y,innerHeight-box.height-4)) + 'px';
}

function closeContextMenu(restoreView = true, restoreFocus = false) {
  const previous = contextMenu; if (!previous) return;
  contextMenu = null; menuSerial++;
  for (const id of ['account-context-menu','account-context-submenu']) { const panel = $('#'+id); panel.hidden = true; panel.innerHTML = ''; }
  if (restoreFocus) {
    const anchor = previous.kind === 'account' ? $('[data-select-account="'+previous.id+'"]') : previous.anchor;
    if (anchor?.isConnected) anchor.focus({preventScroll:true});
  }
  if (previous.native) {
    clearContextFrame();
    invoke('closeNativeContextMenu',{serial:previous.serial}).catch(error=>toast(errorMessage(error),true));
    return;
  }
  const closedSerial=menuSerial;
  if (restoreView) syncView().then(()=>{if(!contextMenu&&menuSerial===closedSerial)clearContextFrame();}).catch(error=>{clearContextFrame();toast(errorMessage(error),true);});
  else clearContextFrame();
}

function clearContextFrame() {
  const frame=$('#context-view-frame'); frame.hidden=true;frame.removeAttribute('src');
}

async function openContextMenu(target, markup, extra = '', nativeItems = []) {
  const serial = ++menuSerial;
  contextMenu = {...target,serial,anchor:document.activeElement,covered:false,backgroundId:state.selectedId};
  const accountId=state.selectedId,current=()=>contextMenu?.serial===serial&&state.selectedId===accountId;
  $('#account-context-menu').hidden = true; $('#account-context-submenu').hidden = true;
  try {
    if (usesNativeWindow() && workspaceVisible() && !modalActive && !selectedAccount()?.isOff) {
      contextMenu.native=true;
      clearContextFrame();
      const choice=await invoke('popupNativeContextMenu',{...target,selectedId:accountId,serial,items:nativeItems});
      if(!current())return null;
      if(!choice){closeContextMenu(false);return null;}
      contextMenu.nativeChoice=choice;
      return serial;
    }
    // The live picture is decoration, not a prerequisite for recovery actions.
    // Do not activate/wait for an unhealthy guest just to open its account menu.
    let timer,previewExpired=false;
    const preview=(async()=>{
      const captured=await invoke('captureView',{accountId});
      if(previewExpired||!current()||!captured.frame)return {captured:null};
      if(captured.accountId!==accountId)throw new Error('当前账号已变化，请重新打开菜单');
      const image=new Image();image.src=captured.frame;await image.decode();
      return {captured};
    })().catch(error=>({error}));
    let outcome;
    try{outcome=await Promise.race([preview,new Promise(resolve=>{timer=setTimeout(()=>{previewExpired=true;resolve({error:new Error('网页预览等待超时')});},350);})]);}
    finally{clearTimeout(timer);}
    if(!current()){if(contextMenu?.serial===serial)closeContextMenu();return null;}
    const captured=outcome.captured;
    const frame=$('#context-view-frame');
    if(captured?.frame){
      frame.src=captured.frame;
      contextMenu.backgroundURL=captured.url;contextMenu.backgroundViewId=captured.viewId;contextMenu.backgroundRevision=captured.navigationRevision;frame.hidden=false;
    }else clearContextFrame();
    contextMenu.covered=true;await syncView();
    if(!current()){if(contextMenu?.serial===serial)closeContextMenu();return null;}
    const panel = $('#account-context-menu'); panel.innerHTML = markup+(outcome.error?'<p class="context-menu-note" role="status">'+escapeHTML(t('网页预览暂不可用，账号菜单仍可使用。'))+'</p>':'');
    $('#account-context-submenu').innerHTML = extra;
    positionContextPanel(panel,target.x,target.y);
    panel.querySelector('[role=menuitem]:not(:disabled)')?.focus({preventScroll:true});
    return serial;
  } catch(error) {
    if(contextMenu?.serial===serial){closeContextMenu();throw error;}
    return null;
  }
}

function showContextSubmenu(focus = false) {
  const trigger = $('#menu-local-more'), panel = $('#account-context-submenu');
  if (!contextMenu || !trigger || !panel.innerHTML) return;
  trigger.setAttribute('aria-expanded','true'); panel.hidden = false;
  const target = trigger.getBoundingClientRect(), width = panel.getBoundingClientRect().width;
  positionContextPanel(panel,target.right+width+2>innerWidth ? target.left-width-2 : target.right+2,target.top);
  if (focus) panel.querySelector('[role=menuitem]:not(:disabled)')?.focus({preventScroll:true});
}

function hideContextSubmenu() {
  $('#account-context-submenu').hidden = true;
  $('#menu-local-more')?.setAttribute('aria-expanded','false');
}

function refreshContextMenu() {
  if (!contextMenu || contextMenu.kind !== 'account') return;
  const account = state.accounts.find(item=>item.id===contextMenu.id);
  if (!account) { closeContextMenu(); return; }
  const current = account.id === state.selectedId, zoom = Number((current ? currentView.zoomLevel : undefined) ?? account.zoomLevel ?? 100);
  $$('[data-current-only]',$('#account-context-menu')).forEach(button=>{button.disabled=!current || button.dataset.liveRequired === 'true' && account.isOff;});
  if ($('#menu-zoom-label')) $('#menu-zoom-label').textContent = '比例：' + zoom + ' %';
  if ($('#menu-zoom-in')) $('#menu-zoom-in').disabled = !current || account.isOff || zoom >= 200;
  if ($('#menu-zoom-out')) $('#menu-zoom-out').disabled = !current || account.isOff || zoom <= 10;
}

async function accountMenu(id, position) {
  const account = state.accounts.find(item=>item.id===id); if (!account) return;
  const native = usesNativeWindow(account), available = getPlatform(account.platform).available !== false;
  const current = id === state.selectedId, layout = state.settings.layout || 'horizontal';
  const peers = platformAccounts(account.platform,layout).filter(item=>layout !== 'vertical' || item.groupId===account.groupId), index = peers.findIndex(item=>item.id===id);
  const anchor = $('[data-select-account="'+id+'"]')?.getBoundingClientRect();
  const point = position || {x:anchor?.right || 60,y:anchor?.bottom || 60};
  const selectedId=state.selectedId,primaryItems=[],extraItems=[];
  let menuItems=primaryItems;
  const button = (key,label,disabled = false,attrs = '') => {
    menuItems.push({id:key,label:key==='menu-local-more'?t('本地功能'):String(label),enabled:!disabled});
    return ui`<button type="button" role="menuitem" id="${key}"${disabled ? ' disabled' : ''} ${attrs}>${label}</button>`;
  };
  const separator=()=>{menuItems.push({type:'separator'});return '<hr>';};
  const zoom = Number(account.zoomLevel || 100);
  const primary = (current && (!native || available) ? button('menu-refresh',native ? '重新启动 Signal' : t('刷新窗口'),native && account.isOff,native ? 'data-current-only data-live-required="true"' : 'data-current-only') +
    button('menu-edit',t('修改窗口'),false,'data-current-only') : '') +
    button('menu-suspend',t('关闭会话'),account.isOff) + button('menu-remove',t('关闭窗口')) + separator() +
    (native ? '' : button('menu-home',t('回到主页'),account.isOff) + button('menu-reload-all',t('刷新全部窗口'))) +
    button('menu-close-all',t('关闭全部窗口')) +
    (native ? '' : button('menu-ip',t('查看窗口IP'),account.isOff) + (current ? separator() +
    button('menu-logs',t('日志目录'),false,'data-current-only') + button('menu-toggle-translations',t('显隐译文'),account.isOff,'data-current-only data-live-required="true"') +
    ui`<div class="context-zoom-row"><span id="menu-zoom-label">比例：${zoom} %</span><button type="button" role="menuitem" id="menu-zoom-in" aria-label="放大网页" data-current-only data-live-required="true">＋</button><button type="button" role="menuitem" id="menu-zoom-out" aria-label="缩小网页" data-current-only data-live-required="true">−</button><button type="button" role="menuitem" id="menu-zoom-reset" data-current-only data-live-required="true">重置</button></div>` : '') +
    '<div class="context-history-row">' + button('menu-back',t('后退'),account.isOff) + button('menu-forward',t('前进'),account.isOff) + '</div>') +
    separator() + button('menu-local-more',html('本地功能 <span aria-hidden="true">›</span>'),false,'aria-haspopup="menu" aria-expanded="false"');
  menuItems=extraItems;
  const extra = (native ? '' : button('menu-environment-templates','网页环境模板')) +
    (['whatsapp','telegram-k','telegram-z'].includes(account.platform)?button('menu-broadcast','群发',account.isOff)+button('menu-timer','定时任务',account.isOff):'') +
    button('menu-open',account.isOff ? t('打开会话') : '进入账号',native && !available) +
    button('menu-up','向前移动',index===0) + button('menu-down','向后移动',index===peers.length-1) +
    (current ? (native ? '' : button('menu-web-tools','账号工具') + button('menu-diagnostics','查看适配检测')) +
    button('menu-manual-translation',t('翻译工具')) + (native ? '' : button('menu-smart-reply','智能回复',$('#smart-reply').disabled)) : '') +
    button('menu-manage-groups','管理分组') + ui`<label class="context-move-group">移动到分组<select id="menu-group">${options(groupsFor(account.platform).map(group=>[group.id,group.name]),account.groupId)}</select></label>` +
    (current && !native ? ui`<p class="context-menu-note">${escapeHTML($('#smart-reply-note').textContent)}</p>` : '');
  extraItems.push({label:t('移动到分组'),submenu:groupsFor(account.platform).map(group=>({id:'menu-group',value:group.id,label:group.name,enabled:group.id!==account.groupId}))});
  primaryItems[primaryItems.length-1]={label:t('本地功能'),submenu:extraItems};
  const serial = await openContextMenu({kind:'account',id,platform:account.platform,...point},primary,extra,primaryItems);
  if (!serial || contextMenu?.serial !== serial) return;
  const handlers=new Map();
  const bind = (key,action,currentOnly = false) => {
    const handler=async () => {
      if (contextMenu?.serial !== serial) return;
      if(state.selectedId!==selectedId||!state.accounts.some(item=>item.id===id&&item.platform===account.platform))throw new Error('当前账号已变化，请重新打开目标账号菜单');
      if (currentOnly) requireCurrentAccount(id);
      closeContextMenu();
      await action();
    };
    handlers.set(key,handler);
    const element = $('#'+key); if (element) element.onclick = run(handler);
  };
  bind('menu-refresh',()=>invoke('navigate',{accountId:id,command:'reload'}),true);
  bind('menu-environment-templates',()=>window.FreeEnvironmentTemplates.open({account,accounts:state.accounts,invoke,showModal,confirmAction,escapeHTML,toast}));
  for(const [key,kind]of [['menu-broadcast','broadcast'],['menu-timer','cron']])bind(key,()=>window.FreeMessageJobs.open({account,accounts:state.accounts,kind,invoke,showModal,escapeHTML,toast}));
  bind('menu-edit',()=>accountModal(account.platform,id),true);
  bind('menu-suspend',()=>mutate('suspendAccount',{id}));
  bind('menu-remove',()=>confirmCloseWindow(id));
  for (const [key,command] of [['menu-home','home'],['menu-back','back'],['menu-forward','forward'],['menu-ip','ip']]) bind(key,()=>invoke('navigate',{accountId:id,command}));
  bind('menu-reload-all',async()=>{
    const result=await invoke('accountAction',{command:'reloadAll',platform:account.platform});
    if(result.failures.length){const first=result.failures[0];throw new Error(`已刷新 ${result.refreshed} 个窗口，${result.failures.length} 个失败。${first.name}：${first.error}`);}
    toast(result.refreshed?`已刷新 ${result.refreshed} 个打开的窗口`:'当前平台没有打开的窗口');
  });
  bind('menu-close-all',()=>confirmCloseAllWindows(account.platform));
  bind('menu-logs',async()=>{const result=await invoke('accountAction',{accountId:id,command:'openLogDir'});const detail=result.collection==='complete'&&result.guestCollected?'网页诊断已采集':result.collection==='not-open'?'网页未打开，未采集网页诊断':'网页诊断未收齐，已保存可用本地日志';toast('日志已保存并打开目录。'+detail);},true);
  bind('menu-toggle-translations',()=>invoke('accountAction',{accountId:id,command:'toggleTranslations'}),true);
  for (const [key,command] of [['menu-zoom-in','zoomIn'],['menu-zoom-out','zoomOut'],['menu-zoom-reset','resetZoom']]) {
    const element = $('#'+key); if (element) element.onclick = run(async()=>{if(contextMenu?.serial!==serial)return;requireCurrentAccount(id);await invoke('navigate',{accountId:id,command});refreshContextMenu();});
  }
  bind('menu-open',async()=>{const serial=++pageSerial;await mutate(state.accounts.find(item=>item.id===id).isOff ? 'resumeAccount' : 'selectAccount',{id},serial);await showWorkspace(account.platform,serial);});
  for (const direction of ['up','down']) bind('menu-'+direction,()=>mutate('moveAccount',{id,direction,layout}));
  bind('menu-web-tools',()=>openWorkspaceTools(id),true); bind('menu-diagnostics',()=>openWorkspaceTools(id,true),true);
  bind('menu-manual-translation',async()=>{setTranslationPanel(true);await setPage('workspace');},true);
  bind('menu-smart-reply',generateSmartReply,true); bind('menu-manage-groups',()=>groupManager(account.platform));
  const moveGroup=async groupId=>{
    if(contextMenu?.serial!==serial)return;
    if(state.selectedId!==selectedId||!state.accounts.some(item=>item.id===id&&item.platform===account.platform)||!groupsFor(account.platform).some(group=>group.id===groupId))throw new Error('账号或分组已变化，请重新打开菜单');
    closeContextMenu();await mutate('moveAccounts',{ids:[id],groupId});
  };
  if(contextMenu.native){
    const choice=contextMenu.nativeChoice;
    if(choice.id==='menu-group')await moveGroup(choice.value);
    else {const handler=handlers.get(choice.id);if(!handler)throw new Error('菜单动作无效');await handler();}
    return;
  }
  $('#menu-group').onchange = run(event=>moveGroup(event.target.value));
  $('#menu-local-more').onclick = ()=>showContextSubmenu(true);
  refreshContextMenu();
}

async function groupContextMenu(id, platform, position) {
  const group = groupsFor(platform).find(item=>item.id===id); if (!group || id==='default') return;
  const selectedId=state.selectedId;
  const serial = await openContextMenu({kind:'group',id,platform,...position},html('<button type="button" role="menuitem" id="group-menu-edit">修改分组</button><button type="button" role="menuitem" id="group-menu-delete">删除分组</button>'),'',[
    {id:'group-menu-edit',label:t('修改分组'),enabled:true},{id:'group-menu-delete',label:t('删除分组'),enabled:true}
  ]);
  if (!serial || contextMenu?.serial!==serial) return;
  if(contextMenu.native){
    if(state.selectedId!==selectedId||!groupsFor(platform).some(item=>item.id===id))throw new Error('账号或分组已变化，请重新打开菜单');
    const choice=contextMenu.nativeChoice.id;closeContextMenu(false);
    if(choice==='group-menu-edit')return groupModal(platform,id);
    if(choice==='group-menu-delete')return confirmDeleteGroup(group,platform);
    throw new Error('菜单动作无效');
  }
  $('#group-menu-edit').onclick = run(()=>{closeContextMenu();return groupModal(platform,id);});
  $('#group-menu-delete').onclick = run(()=>{closeContextMenu();return confirmDeleteGroup(group,platform);});
}


function requireCurrentAccount(id) {
  if (state.selectedId !== id || !state.accounts.some(account => account.id === id)) throw new Error('当前账号已变化，请重新打开目标账号菜单');
}

async function openWorkspaceTools(id, diagnostics = false) {
  if (id) requireCurrentAccount(id);
  closeModal(); if (!await setPage('settings')) return; $('#account-tools').scrollIntoView({block:'start'});
  if (diagnostics) { const target = $('.workspace-diagnostics'); target.tabIndex = -1; target.focus({preventScroll:true}); }
}

async function confirmCloseWindow(id) {
  const account = state.accounts.find(item => item.id === id); if (!account) return;
  await confirmAction(t('温馨提示'),t('确定关闭当前聊天窗口？'),async ({closeIfCurrent}) => {
    const serial = ++pageSerial;
    if (state.accounts.some(item => item.id === id)) await mutate('deleteAccount',{id},serial);
    if (closeIfCurrent() && !state.accounts.length) await setPage('home',serial);
  },{label:t('确定'),variant:'close-window',description:`窗口：${account.name}。关闭窗口将移除该账号配置，网页登录资料保留。`});
}


async function confirmCloseAllWindows(platform) {
  const opener = modalSerial, menuOpener = menuSerial;
  const snapshot = await invoke('getState');
  if (opener !== modalSerial || menuOpener !== menuSerial) return;
  if (!Array.isArray(snapshot.runtime?.openAccountIds)) throw new Error('无法读取实时窗口清单，请重新打开账号菜单');
  const open = new Set(snapshot.runtime.openAccountIds);
  const targets = snapshot.accounts.filter(account => account.platform === platform && open.has(account.id));
  if (!targets.length) { toast('本平台没有已打开的窗口'); return; }
  const ids = targets.map(account => account.id), name = getPlatform(platform).name;
  await confirmAction(t('温馨提示'),`确定关闭 ${name} 的全部 ${targets.length} 个已打开窗口？\n\n${targets.map(account => account.name).join('\n')}\n\n保留登录目录和网页登录资料。本次仅关闭此名单中仍打开的窗口，名单之外后来打开的窗口不受影响。`,async ({closeIfCurrent}) => {
    const serial = ++pageSerial;
    const result = await mutate('accountAction',{command:'closeWindows',platform,ids},serial);
    if (!Array.isArray(result.closedWindowIds) || !Array.isArray(result.skippedWindowIds)) throw new Error('关闭结果缺少目标清单，请核对当前窗口列表');
    if (closeIfCurrent() && !state.accounts.length) await setPage('home',serial);
    toast(`已关闭 ${result.closedWindowIds.length} 个窗口，跳过 ${result.skippedWindowIds.length} 个已变化目标；登录目录保留`);
  },{label:t('确定')});
}

async function groupManager(platform = activePlatformFamily !== 'all' ? activePlatformFamily : selectedAccount()?.platform) {
  if (!platform) throw new Error('先选择一个平台账号，再管理该平台分组');
  const groups = groupsFor(platform);
  if (!await showModal(`${getPlatform(platform).name} · 账号分组`,ui`<div class="modal-body"><div id="groups-list">${groups.map((group,index)=>ui`<div class="group-manage-row"><strong>${escapeHTML(group.id==='default'?t('default'):group.name)}${!group.platform && group.id!=='default' ? '（历史全局组）' : ''}</strong><span class="muted">${state.accounts.filter(account=>account.platform===platform&&account.groupId===group.id).length} 个</span><button type="button" class="text-button" data-move-group="${escapeHTML(group.id)}" data-direction="up"${index===0?' disabled':''}>↑</button><button type="button" class="text-button" data-move-group="${escapeHTML(group.id)}" data-direction="down"${index===groups.length-1?' disabled':''}>↓</button>${group.id==='default'?'':ui`<button type="button" class="text-button" data-rename-group="${escapeHTML(group.id)}">修改分组</button><button type="button" class="text-button" data-delete-group="${escapeHTML(group.id)}">删除</button>`}</div>`).join('')}</div><div class="group-manager-add"><button id="group-add" type="button" class="button primary">新增分组</button></div><div id="modal-error" class="inline-error" hidden></div><p class="form-note">默认分组可排序，不能修改名称或删除。删除分组后，成员迁回默认分组。</p></div><div class="modal-footer"><button id="groups-done" type="button" class="button primary">完成</button></div>`)) return;
  const owner = modalSerial;
  $('#groups-done').onclick=closeModal;
  $('#group-add').onclick=run(()=>groupModal(platform,null,true));
  $$('[data-move-group]').forEach(button=>{button.onclick=run(async()=>{await mutate('moveGroup',{platform,id:button.dataset.moveGroup,direction:button.dataset.direction});if(owner===modalSerial)await groupManager(platform);});});
  $$('[data-rename-group]').forEach(button=>{button.onclick=run(()=>groupModal(platform,button.dataset.renameGroup,true));});
  $$('[data-delete-group]').forEach(button=>{button.onclick=run(()=>{const group=state.groups.find(item=>item.id===button.dataset.deleteGroup);if(group)return confirmDeleteGroup(group,platform,true);});});
}

async function groupModal(platform, id = null, returnToManager = false) {
  const group = id ? groupsFor(platform).find(item=>item.id===id) : null;
  if (id==='default') throw new Error('默认分组不能修改');
  if (id && !group) throw new Error('分组已不存在');
  if (!await showModal(group?t('修改分组'):t('新增分组'),ui`<form id="group-form"><div class="modal-body"><label class="sr-only" for="group-name">分组名称</label><input id="group-name" name="name" data-testid="group-name" required maxlength="10" value="${escapeHTML(group?.name || '')}" placeholder="请输入分组名称，最长10字符" autocomplete="off"><div id="modal-error" class="inline-error" role="alert" hidden></div></div><div class="modal-footer"><button id="group-cancel" type="button" class="button secondary">取消</button><button id="group-confirm" type="submit" class="button primary">确定</button></div></form>`,'group')) return;
  const form=$('#group-form'),input=form.elements.name,confirm=$('#group-confirm'),owner=modalSerial;
  const isCurrent=()=>owner===modalSerial&&$('#group-form')===form&&$('#modal').open;
  const enable=()=>{confirm.disabled=!input.value || input.value.length>10&&input.value!==group?.name;};
  input.oninput=enable;enable();$('#group-cancel').onclick=closeModal;
  form.onsubmit=async event=>{
    event.preventDefault();if(!isCurrent()||!form.reportValidity())return;
    const name=input.value;
    if(!name.trim()){modalError(new Error('请输入分组名称'));return;}
    if(name.length>10&&name!==group?.name){modalError(new Error('分组名称最长10字符'));return;}
    confirm.disabled=true;
    try {await mutate('saveGroup',{...(group?{id:group.id}:{}),name,platform:group?group.platform:platform});if(isCurrent()){if(returnToManager)await groupManager(platform);else closeModal();}}
    catch(error){if(isCurrent()){modalError(error);enable();}}
  };
}

async function confirmDeleteGroup(group, platform, returnToManager = false) {
  if(group.id==='default')throw new Error('默认分组不能删除');
  await confirmAction(t('温馨提示'),`删除分组后，分组中的窗口将移动到默认分组中，确定删除该分组？\n分组：${group.name}`,async({isCurrent,closeIfCurrent})=>{await mutate('deleteGroup',{id:group.id});if(returnToManager&&isCurrent())await groupManager(platform);else closeIfCurrent();},{label:t('确定')});
}



async function replyModal(id) {
  const reply = state.quickReplies.find(item => item.id === id);
  if (!await showModal(reply ? '编辑快捷回复' : '新建快捷回复',ui`<form id="reply-form"><div class="modal-body"><div class="form-grid"><label>回复标题<input name="title" data-testid="reply-title" required maxlength="100" value="${escapeHTML(reply?.title || '')}" placeholder="例如：首次问候"></label><label>话术分组<input name="group" maxlength="60" value="${escapeHTML(reply?.group || '常用')}" placeholder="例如：客户服务"></label><label class="span-two">回复内容<textarea name="text" data-testid="reply-text" required maxlength="20000" placeholder="输入经常使用的回复内容">${escapeHTML(reply?.text || '')}</textarea></label></div><div id="modal-error" class="inline-error" hidden></div></div><div class="modal-footer"><button id="reply-cancel" class="button secondary" type="button">取消</button><button class="button primary" type="submit" data-testid="reply-save">保存回复</button></div></form>`)) return;
  $('#reply-cancel').onclick = closeModal;
  $('#reply-form').onsubmit = event => { event.preventDefault(); const form = event.currentTarget; submitModal(form,async ({closeIfCurrent}) => { await mutate('saveQuickReply',{...(reply ? {id} : {}),title:form.elements.title.value.trim(),text:form.elements.text.value.trim(),group:form.elements.group.value.trim() || '常用'}); if(closeIfCurrent())toast('快捷回复已保存'); }); };
}

async function copy(text, message = '已复制到剪贴板') { await invoke('copyText',{text}); toast(message); }

function invalidateToolTranslation() {
  translationRevision++;
  translationBusy=false;
  translationOutput='';
  $('#translate-result').textContent='翻译后的内容将显示在这里';
  $('#translate-result').classList.remove('has-result');
  $('#copy-translation').disabled=true;
  $('#translate-error').hidden=true;
  $('#translate-run').disabled=false;
  $('#translate-run').innerHTML=html('翻译 <span>→</span>');
}

function renderToolLanguages() {
  if(toolLanguagesDirty)return;
  const value=state.settings.translationTool;
  for(const [id,language,allowAuto]of [['translate-from',value.from,true],['translate-to',value.to,false]]){
    const select=$('#'+id);
    if(![...select.options].some(option=>option.value===language))select.innerHTML=languageOptions(language,allowAuto);
    if(select.value!==language)select.value=language;
  }
}

async function saveToolLanguages() {
  const value={from:$('#translate-from').value,to:$('#translate-to').value},revision=++toolLanguageRevision;
  toolLanguagesDirty=true;
  invalidateToolTranslation();
  const write=()=>invoke('saveSettings',{translationTool:value});
  // A reported failed save must not prevent the user's next explicit attempt.
  const pending=toolLanguageWrite.then(write,write);toolLanguageWrite=pending;
  try{
    const saved=await pending;
    if(revision===toolLanguageRevision){state.settings.translationTool=saved.settings.translationTool;toolLanguagesDirty=false;renderToolLanguages();for(const id of ['translate-from','translate-to'])$('#'+id).removeAttribute('aria-invalid');}
  }catch(error){
    if(revision===toolLanguageRevision){for(const id of ['translate-from','translate-to'])$('#'+id).setAttribute('aria-invalid','true');$('#translate-error').textContent='语言未保存，请重新选择后重试：'+errorMessage(error);$('#translate-error').hidden=false;}
    throw error;
  }
}

async function translateText() {
  if (translationBusy) return;
  const text = $('#translate-input').value.trim();
  if (!text) { $('#translate-input').focus(); return; }
  const revision=++translationRevision,from=$('#translate-from').value,to=$('#translate-to').value;
  translationBusy = true;
  translationOutput = '';
  $('#translate-result').textContent = '正在翻译…';
  $('#translate-result').classList.remove('has-result');
  $('#copy-translation').disabled = true;
  $('#translate-run').disabled = true;
  $('#translate-run').textContent = '翻译中…';
  $('#translate-error').hidden = true;
  try {
    const result = await invoke('translate',{text,from,to});
    if(revision!==translationRevision)return;
    if (typeof result?.text !== 'string' || !result.text.trim()) throw new Error('翻译服务没有返回有效译文。');
    translationOutput = result.text;
    $('#translate-result').textContent = translationOutput;
    $('#translate-result').classList.add('has-result');
    $('#copy-translation').disabled = false;
  } catch (error) {
    if(revision!==translationRevision)return;
    $('#translate-result').textContent = '翻译未完成，请检查服务配置或重试。';
    $('#translate-error').textContent = errorMessage(error);
    $('#translate-error').hidden = false;
  } finally {
    if(revision===translationRevision){translationBusy = false;$('#translate-run').disabled = false;$('#translate-run').innerHTML = html('翻译 <span>→</span>');}
  }
}

async function saveAccountTranslation(patch, target = quickEditTarget()) {
  if (target.key !== quickEditTarget().key) throw new Error('账号、聊天对象、翻译服务或作用范围已变化，请重新确认');
  const account = state.accounts.find(item => item.id === target.accountId); if (!account) return;
  try {
    if (target.scope === 'conversation') {
      if (!target.conversationId) throw new Error('当前聊天对象没有稳定标识，不能保存对象覆盖');
      if (patch.prohibitChinese === false && account.translation.prohibitChinese) throw new Error('账号禁止发汉字总开关已强制开启，请在“账号默认”范围关闭');
      if (patch.group === true && !account.translation.group) throw new Error('账号群组/频道翻译总开关已关闭，请先在“账号默认”范围开启');
      await mutate('saveConversationTranslation',{accountId:target.accountId,conversationId:target.conversationId,kind:target.kind === 'channel' ? 'group' : target.kind,translation:patch});
    } else await mutate('saveAccount',{id:account.id,translation:patch});
  } catch (error) { renderSelectedAccount(); throw error; }
}


async function confirmGroupEnable(callback) {
  await confirmAction('开启群组 / 频道翻译','开启后，当前范围内的群聊和频道文字会发送到所选翻译服务，可能增加 API 用量。确认开启？',async ({closeIfCurrent}) => { await callback(); closeIfCurrent(); },{label:'开启群翻译'});
}

function confirmAccountGroupEnable() {
  // A separate top-layer dialog preserves the account form and its unsaved fields.
  const prompt = document.createElement('dialog');
  prompt.className = 'modal group-translation-confirm';
  prompt.dataset.testid = 'account-group-dialog';
  prompt.setAttribute('aria-labelledby','account-group-dialog-title');
  prompt.setAttribute('aria-describedby','account-group-dialog-message');
  prompt.innerHTML = ui`<div class="modal-header"><h2 id="account-group-dialog-title">开启群组 / 频道翻译</h2></div><div class="modal-body"><p id="account-group-dialog-message" class="confirmation-text">群聊与频道文字将发送到所选翻译服务，可能增加 API 用量。确认开启群组与频道翻译？</p></div><div class="modal-footer"><button type="button" class="button secondary" data-testid="account-group-cancel">取消</button><button type="button" class="button primary" data-testid="account-group-accept">确认开启</button></div>`;
  document.body.append(prompt);
  accountGroupPrompt = prompt;
  return new Promise(resolve => {
    prompt.addEventListener('cancel',event => event.preventDefault());
    prompt.addEventListener('close',() => {
      const confirmed = prompt.returnValue === 'confirm';
      if (accountGroupPrompt === prompt) accountGroupPrompt = null;
      prompt.remove();
      resolve(confirmed);
    },{once:true});
    $('[data-testid=account-group-cancel]',prompt).onclick = () => prompt.close('cancel');
    $('[data-testid=account-group-accept]',prompt).onclick = () => prompt.close('confirm');
    prompt.showModal();
    $('[data-testid=account-group-cancel]',prompt).focus();
  });
}

async function fillDraft(text) {
  const account = selectedAccount(), context = conversation();
  if (!account || account.isOff) throw new Error('请先打开要填入的账号会话');
  if (usesNativeWindow(account)) throw new Error('请在 Signal 中粘贴草稿');
  if (!context.key) throw new Error('当前聊天对象没有可靠标识，请进入已适配会话后重试');
  const serial = ++pageSerial;
  const result = await invoke('fillChatDraft',{text,accountId:account.id,conversationKey:context.key});
  if (result?.ok === false) throw new Error(result.error || '草稿未填入');
  await setPage('workspace',serial); toast('已插入当前草稿，请核对后自行发送');
}

function renderSmartReply() {
  const account = selectedAccount(), context = conversation(), translation = effectiveTranslation();
  const allowed = context.kind === 'private' || (['group','channel'].includes(context.kind) && translation.group);
  const reason = !account || account.isOff ? '请先打开账号会话。' : !context.id || !context.key ? '当前会话缺少可靠标识，暂不可生成。' : context.kind === 'unknown' ? '会话类型未知，请先设置为私聊或群聊。' : !allowed ? '群聊 / 频道需先开启群组翻译。' : '';
  $('#smart-reply').disabled = usesNativeWindow(account) || smartReplyBusy || !!reason;
  $('#smart-reply').textContent = smartReplyBusy ? '生成中…' : '✧ 智能回复';
  $('#smart-reply').title = reason || '读取当前会话最新已加载的最多 10 条原文，按我方语言生成回复并填入草稿，不自动发送';
  $('#smart-reply-note').textContent = '会将当前会话最新已加载的最多 10 条原文发送到设置中的 AI 助手服务，按我方语言生成草稿，不自动发送。' + (reason ? ' ' + reason : '');
  $('#smart-reply-last').hidden = !smartReplyResult;
  if (smartReplyResult?.contextScope === 'incoming-only') $('#smart-reply-note').textContent += ' 上次结果仅使用可识别来信。' + (smartReplyResult.scopeReason || '');
}

function retainSmartReplyResult(result,notify=true) {
  if(typeof result?.text!=='string'||!result.text.trim())throw new Error('AI 助手服务没有返回可用回复');
  smartReplyResult={text:result.text,filled:result.filled===true,reason:result.reason||'',contextScope:result.contextScope||'',scopeReason:result.scopeReason||'',accountId:result.accountId,accountName:result.accountName||'',conversationKey:result.conversationKey};
  renderSmartReply();
  if(notify&&!smartReplyResult.filled)toast('AI 回复已生成，尚未回填；结果已保留，可在“上次结果”查看和复制。');
}

async function showSmartReplyResult() {
  const result = smartReplyResult; if (!result) return;
  if (!await showModal(result.filled ? '智能回复已填入草稿' : '回复已生成，尚未填入',ui`<div class="modal-body"><p class="form-note" data-testid="smart-reply-result-source">${escapeHTML('来源账号：'+(result.accountName||result.accountId)+'；会话：'+result.conversationKey+'。仅本次运行保留，新结果会替换上次结果。')}</p><p class="form-note" data-testid="smart-reply-result-reason">${escapeHTML(result.reason || (result.filled ? '已填入生成时的会话草稿，请核对内容后自行发送。' : '会话或输入框状态发生变化，结果已保留，可复制后自行使用。'))}</p><label class="form-grid">生成结果<textarea id="smart-reply-result-text" data-testid="smart-reply-result-text" readonly>${escapeHTML(result.text)}</textarea></label><p class="form-note" data-testid="smart-reply-result-scope">${escapeHTML(result.contextScope === 'incoming-only' ? '本次仅使用最近最多 10 条可识别来信。' + (result.scopeReason || '') : result.scopeReason || '仅基于生成时最近最多 10 条可识别文字；不代表已读取完整聊天历史。')}</p></div><div class="modal-footer"><button id="smart-reply-result-close" type="button" class="button secondary">关闭</button><button id="smart-reply-result-copy" data-testid="smart-reply-result-copy" type="button" class="button primary">复制结果</button></div>`)) return;
  $('#smart-reply-result-close').onclick = closeModal;
  $('#smart-reply-result-copy').onclick = run(() => copy(result.text));
}

async function generateSmartReply() {
  if (smartReplyBusy || $('#smart-reply').disabled) return;
  const account = selectedAccount(), context = conversation();
  smartReplyBusy = true; renderSmartReply();
  try {
    const result = await invoke('generateSmartReply',{accountId:account.id,conversationKey:context.key});
    retainSmartReplyResult(result,false);
  } catch (error) { toast('智能回复未完成：' + errorMessage(error),true); }
  finally { smartReplyBusy = false; renderSmartReply(); }
}


function renderAIMessages() {
  const messages = $('#ai-messages');
  if (!aiHistory.length) messages.innerHTML = html('<div class="ai-welcome"><div class="ai-star">✧</div><h2>今天，有什么可以帮你？</h2><p>配置自购 OpenAI API 后即可提问。回复可以复制或插入当前聊天草稿。</p><div class="ai-suggestions"><button data-ai-prompt="请帮我写一段自然、友好的首次问候。">写一段友好问候</button><button data-ai-prompt="请帮我润色一段客户回复，我会接着提供原文。">润色客户回复</button><button data-ai-prompt="请帮我解释一句外语表达，我会接着提供原文。">理解外语表达</button></div></div>');
  else messages.innerHTML = aiHistory.map((message,index) => ui`<div class="ai-message ${message.role}"><span class="ai-avatar">${message.role === 'user' ? '我' : '✧'}</span><div><div class="ai-message-content">${escapeHTML(message.content)}</div><div class="ai-message-actions">${message.role === 'assistant' ? ui`<button data-copy-ai="${index}">复制回复</button><button data-fill-ai="${index}">插入当前草稿</button><button data-delete-ai="${index}"${aiLoading ? ' disabled' : ''}>删除本条问答</button>` : ui`<button data-reask-ai="${index}">再次提问</button>`}</div></div></div>`).join('');
  if (aiLoading) messages.insertAdjacentHTML('beforeend',ui`<div class="ai-message"><span class="ai-avatar">✧</span><div class="ai-message-content" data-testid="ai-stream">${aiStreamText ? escapeHTML(aiStreamText) : html('<span class="spinner"></span> 正在思考…')}</div></div>`);
  messages.scrollTop = messages.scrollHeight;
}


function trimAIHistory(messages, maxPairs = 100) {
  const complete = [];
  let userMessage;
  for (const message of messages) {
    if (message.role === 'user') userMessage = message;
    else if (message.role === 'assistant' && userMessage) {
      complete.push(userMessage,message);
      userMessage = undefined;
    }
  }
  return complete.slice(-maxPairs * 2);
}

async function loadAIHistory() {
  try {
    const messages = await invoke('getAIHistory');
    if (!Array.isArray(messages)) throw new Error('AI 历史数据格式不正确。');
    aiHistory = trimAIHistory(messages.filter(message => ['user','assistant'].includes(message.role) && typeof message.content === 'string'));
    aiLoaded = true;
    renderAIMessages();
  } catch (error) {
    $('#ai-error').textContent = `无法读取对话历史：${errorMessage(error)}`;
    $('#ai-error').hidden = false;
    throw error;
  }
}

async function sendAIMessage() {
  if (aiLoading) return; if (!aiLoaded) await loadAIHistory();
  const content = $('#ai-input').value.trim(); if (!content) return;
  const previousHistory = [...aiHistory]; aiHistory = trimAIHistory(aiHistory,99); aiHistory.push({role:'user',content});
  aiLoading = true; aiCancelled = false; aiStreamText = ''; aiRequestId = crypto.randomUUID();
  $('#ai-send').disabled = true; $('#ai-clear').disabled = true; $('#ai-cancel').hidden = false; $('#ai-error').hidden = true; $('#ai-input').value = ''; renderAIMessages();
  let replied = false;
  try {
    const result = await invoke('askAI',{messages:aiHistory.map(item => ({role:item.role,content:item.content})),requestId:aiRequestId});
    if (aiCancelled) throw new Error('已停止生成；原问题已恢复');
    if (typeof result?.text !== 'string' || !result.text.trim()) throw new Error('AI 服务没有返回有效内容');
    aiHistory.push({role:'assistant',content:result.text}); aiHistory = trimAIHistory(aiHistory); replied = true;
    await invoke('saveAIHistory',{messages:aiHistory});
  } catch (error) {
    if (!replied) { aiHistory = previousHistory; $('#ai-input').value = content; }
    $('#ai-error').textContent = (replied ? '回复已收到，但保存历史失败：' : '') + errorMessage(error); $('#ai-error').hidden = false;
  } finally {
    aiLoading = false; aiRequestId = null; aiStreamText = ''; $('#ai-send').disabled = false; $('#ai-clear').disabled = false; $('#ai-cancel').hidden = true; renderAIMessages();
  }
}

async function openSettings() { await setPage('settings'); }

function setupEvents() {
  $('#restart-update').onclick=run(async()=>{const result=await invoke('restartUpdate');if(result.phase==='current')toast(t('当前版本无需更新'));});
  $('#smart-reply').onclick = run(generateSmartReply);
  $('#smart-reply-last').onclick = run(showSmartReplyResult);
  $$('[data-page]').forEach(button => { button.onclick = run(() => button.dataset.page === 'workspace' ? showWorkspace() : setPage(button.dataset.page)); });
  $$('[data-window]').forEach(button => { button.onclick = run(() => invoke('window',{command:button.dataset.window})); });
  $$('[data-navigate]').forEach(button => { button.onclick = run(() => invoke('navigate',{accountId:state.selectedId,command:button.dataset.navigate})); });
  $('#telegram-arrival-recheck').onclick = run(recheckTelegramActivity);
  $('#home-workspace').onclick = run(() => showWorkspace(state.currentPlatform || 'all'));
  $('#sidebar-add').onclick = run(() => setPage('home'));
  $('#close-current-window').onclick = run(() => { const account = selectedAccount(); if (account) return confirmCloseWindow(account.id); });
  $('#workspace-tools-back').onclick = run(() => setPage('workspace'));
  $('#signal-restart').onclick = run(() => invoke('navigate',{accountId:state.selectedId,command:'reload'}));
  $('#empty-add').onclick = run(async () => { const account = selectedAccount(); if (account?.isOff) { const serial=++pageSerial; await mutate('resumeAccount',{id:account.id},serial); } else await addWorkspaceAccount(); });
  $('#platform-search').oninput = renderPlatforms; $('#account-search').oninput = renderAccounts; $('#reply-search').oninput = renderReplies;
  $('#all-platforms').onclick = () => { addedPlatformsOnly = false; renderPlatforms(); }; $('#added-platforms').onclick = () => { addedPlatformsOnly = true; renderPlatforms(); }; $('#platform-clear').onclick = resetPlatformFilters;
  $('#platform-grid').onclick = run(event => { if (event.target.closest('[data-testid="update-signal"]')) return runSignalUpdate(); if (event.target.closest('[data-reset-platforms]')) return resetPlatformFilters(); const button = event.target.closest('[data-add-platform]'); if (button) return accountModal(button.dataset.addPlatform); });
  $('#sidebar-apps').onclick = run(async event => { const button = event.target.closest('[data-platform-family]'); if (button) await showWorkspace(button.dataset.platformFamily); });
  $('#sidebar-apps').onkeydown = run(async event => { const button = event.target.closest('[data-platform-family]'); if (button && event.altKey && ['ArrowUp','ArrowDown'].includes(event.key)) { event.preventDefault(); await mutate('movePlatform',{platform:button.dataset.platformFamily,direction:event.key === 'ArrowUp' ? 'up' : 'down'}); $('#sidebar-apps').querySelector('[data-platform-family="'+button.dataset.platformFamily+'"]')?.focus(); } });
  $('#sidebar-apps').ondragstart = event => { const item = event.target.closest('[data-platform-family]'); if (!item) return; dragged = {platform:item.dataset.platformFamily}; event.dataTransfer.setData('text/plain',dragged.platform); };
  $('#sidebar-apps').ondragover = event => { if (dragged?.platform && event.target.closest('[data-platform-family]')) event.preventDefault(); };
  $('#sidebar-apps').ondrop = run(async event => { event.preventDefault(); const item = event.target.closest('[data-platform-family]'); if (!item || !dragged?.platform) return; const ids = [...new Set([...(state.platformOrder || []),...state.accounts.map(account => account.platform)])].filter(id => state.accounts.some(account => account.platform === id)); const from = ids.indexOf(dragged.platform), to = ids.indexOf(item.dataset.platformFamily); if (from >= 0 && to >= 0) { ids.splice(to,0,...ids.splice(from,1)); await mutate('reorderPlatforms',{ids}); } dragged = null; });
  $('#account-group-add').onclick = run(()=>{const platform=activePlatformFamily!=='all'?activePlatformFamily:selectedAccount()?.platform;if(!platform)throw new Error('请先选择平台账号');return groupModal(platform);});
  $('#account-fold').onclick = () => { if (state.settings.layout === 'vertical') accountsCompressed = !accountsCompressed; else tabsExpanded = !tabsExpanded; renderAccounts(); scheduleView(); };
  $('#account-list').onwheel = event => { if (state.settings.layout !== 'vertical' && !tabsExpanded && Math.abs(event.deltaY) > Math.abs(event.deltaX)) { $('#account-list').scrollLeft += event.deltaY; event.preventDefault(); } };
  $('#account-list').onclick = run(async event => {
    const groupToggle = event.target.closest('[data-toggle-group]'); if (groupToggle) { const key = groupToggle.dataset.toggleGroup; if (collapsedGroups.has(key)) collapsedGroups.delete(key); else collapsedGroups.add(key); renderAccounts(); scheduleView(); return; }
    const groupAdd = event.target.closest('[data-group-add]'); if (groupAdd) return accountModal(groupAdd.dataset.groupPlatform,null,groupAdd.dataset.groupAdd);
    const groupMenu = event.target.closest('[data-group-menu]'); if(groupMenu){const box=groupMenu.getBoundingClientRect();return groupContextMenu(groupMenu.dataset.groupMenu,groupMenu.dataset.groupPlatform,{x:box.right,y:box.bottom});}
    if (event.target.closest('[data-add-tab]')) return addWorkspaceAccount();
    const close = event.target.closest('[data-close-account]'); if (close) return confirmCloseWindow(close.dataset.closeAccount);
    const reopen = event.target.closest('[data-resume-account]'); if (reopen) { const serial=++pageSerial; await mutate('resumeAccount',{id:reopen.dataset.resumeAccount},serial); return; }
    const item = event.target.closest('[data-select-account]'); if (!item) return;
    if (event.ctrlKey || event.metaKey) { const id = item.dataset.selectAccount; if (selectedDragAccounts.has(id)) selectedDragAccounts.delete(id); else selectedDragAccounts.add(id); renderAccounts(); return; }
    const serial=++pageSerial; selectedDragAccounts.clear(); await mutate('selectAccount',{id:item.dataset.selectAccount},serial);
  });
  $('#account-list').onkeydown = event => { if ((event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') && event.target.matches('[data-select-account]')) { event.preventDefault(); accountMenu(event.target.dataset.selectAccount,{x:event.target.getBoundingClientRect().left+12,y:event.target.getBoundingClientRect().bottom}).catch(error => toast(errorMessage(error),true)); return; } if (['Enter',' '].includes(event.key) && event.target.matches('[data-select-account]')) { event.preventDefault(); event.target.click(); } };
  $('#account-list').oncontextmenu = run(event=>{const item=event.target.closest('[data-select-account]');if(item){event.preventDefault();return accountMenu(item.dataset.selectAccount,{x:event.clientX,y:event.clientY});}const group=event.target.closest('[data-group-id]');if(group){event.preventDefault();return groupContextMenu(group.dataset.groupId,group.dataset.groupPlatform,{x:event.clientX,y:event.clientY});}});
  $('#account-list').onpointerover = run(event=>{const button=event.target.closest('[data-group-menu]');if(button&&!button.contains(event.relatedTarget)){const box=button.getBoundingClientRect();return groupContextMenu(button.dataset.groupMenu,button.dataset.groupPlatform,{x:box.right,y:box.bottom});}});
  $('#account-list').ondragstart = event => { const groupHandle = event.target.closest('[data-drag-group]'); if (groupHandle) { const group = state.groups.find(item => item.id === groupHandle.dataset.dragGroup); dragged = {groupId:group.id,platformId:groupHandle.closest('[data-group-platform]').dataset.groupPlatform}; event.dataTransfer.setData('text/plain',group.id); return; } const item = event.target.closest('[data-select-account]'); if (!item) return; const account = state.accounts.find(account => account.id === item.dataset.selectAccount); if (!selectedDragAccounts.has(account.id)) selectedDragAccounts.clear(); selectedDragAccounts.add(account.id); const ids = platformAccounts(account.platform).filter(item=>selectedDragAccounts.has(item.id)).map(item=>item.id); dragged = {ids,platformId:account.platform}; event.dataTransfer.setData('text/plain',ids.join(',')); };
  $('#account-list').ondragover = event => { if ((dragged?.ids || dragged?.groupId) && (event.target.closest('[data-select-account]') || event.target.closest('[data-group-id]'))) event.preventDefault(); };
  $('#account-list').ondrop = run(async event => {
    event.preventDefault(); const move = dragged; dragged = null;
    if (move?.groupId) { const targetGroup = event.target.closest('[data-group-id]'); if (!targetGroup) return; const target = state.groups.find(group => group.id === targetGroup.dataset.groupId); if (targetGroup.dataset.groupPlatform !== move.platformId) throw new Error('分组只能在同一平台内排序'); const ids = groupsFor(move.platformId).map(group=>group.id), from = ids.indexOf(move.groupId), to = ids.indexOf(target.id); ids.splice(to,0,...ids.splice(from,1)); await mutate('reorderGroups',{platform:move.platformId,ids}); return; }
    if (!move?.ids) return;
    const target = event.target.closest('[data-select-account]'), group = event.target.closest('[data-group-id]');
    const targetAccount = target && state.accounts.find(account => account.id === target.dataset.selectAccount);
    const platform = targetAccount?.platform || group?.dataset.groupPlatform; if (platform !== move.platformId) throw new Error('账号不能拖到其他平台');
    if (targetAccount && move.ids.includes(targetAccount.id)) return;
    if (state.settings.layout === 'vertical') await mutate('moveAccounts',{ids:move.ids,groupId:targetAccount?.groupId || group.dataset.groupId,...(targetAccount ? {beforeId:targetAccount.id} : {})});
    else { const ids = platformAccounts(platform,'horizontal').map(account=>account.id).filter(id=>!move.ids.includes(id)); const index = targetAccount ? ids.indexOf(targetAccount.id) : ids.length; ids.splice(index < 0 ? ids.length : index,0,...move.ids); await mutate('reorderAccounts',{platform,ids,layout:'horizontal'}); }
    selectedDragAccounts.clear(); renderAccounts();
  });
  document.addEventListener('dragend',() => { dragged = null; });
  $('#current-account-edit').onclick = run(() => { const account = selectedAccount(); if (account) return accountModal(account.platform,account.id); });
  $('#manage-groups').onclick = run(()=>groupManager());
  $('#translation-scope').onchange = renderSelectedAccount;
  $('#conversation-reset').onclick = run(async () => { const account = selectedAccount(), context = conversation(); if (account && context.id) { await mutate('clearConversationTranslation',{accountId:account.id,conversationId:context.id}); toast('已恢复账号默认翻译设置'); } });
  $('#auto-translation-toggle').onchange = run(() => {
    const checked = $('#auto-translation-toggle').checked;
    return saveAccountTranslation({incoming:checked,outgoing:checked});
  });
  $('#quick-prohibit-chinese').onchange = run(() => saveAccountTranslation({prohibitChinese:$('#quick-prohibit-chinese').checked}));
  for (const id of Object.keys(quickFields)) {
    const input = $('#'+id);
    input.onfocus = () => {
      if (quickEdits.get(id)?.target.key !== quickEditTarget().key) renderSelectedAccount();
    };
    input.oninput = () => {
      const draft = quickEdits.get(id);
      if (!draft || draft.cancelled || draft.target.key !== quickEditTarget().key) return;
      draft.value = input.value; draft.dirty = true; draft.revision++;
    };
    input.onchange = run(() => saveQuickField(id));
    input.onblur = run(async () => {
      await saveQuickField(id);
      if (!quickEdits.get(id)?.dirty) renderSelectedAccount();
    });
  }
  $('#quick-group').onchange = run(async () => { const target = quickEditTarget(); if ($('#quick-group').checked) { $('#quick-group').checked = false; await confirmGroupEnable(() => saveAccountTranslation({group:true},target)); } else await saveAccountTranslation({group:false},target); });
  $('#conversation-label').onclick = run(async () => {
    const account = selectedAccount(), context = conversation(); if (!account || !context.id) return;
    if (!await showModal('当前聊天对象类型',ui`<form id="conversation-kind-form"><div class="modal-body"><p class="form-note">请按实际会话选择。仅保存到当前稳定对象标识；群翻译关闭时，群聊与频道不自动翻译；消息按各自已确认来源处理。</p><label class="form-grid">会话类型<select name="kind">${options([['unknown','未知（待识别）'],['private','私聊'],['group','群聊 / 频道']],account.chatSettings?.[context.id]?.kind || (context.kind === 'channel' ? 'group' : context.kind))}</select></label><div id="modal-error" class="inline-error" hidden></div></div><div class="modal-footer"><button class="button primary" type="submit">保存</button></div></form>`)) return;
    $('#conversation-kind-form').onsubmit = event => { event.preventDefault(); const form = event.currentTarget; submitModal(form,async ({closeIfCurrent}) => { await mutate('saveConversationTranslation',{accountId:account.id,conversationId:context.id,kind:form.elements.kind.value,translation:{}}); closeIfCurrent(); }); };
  });
  $('#toggle-translation-quickbar').onclick = () => { quickbarExpanded = !quickbarExpanded; renderSelectedAccount(); scheduleView(); };
  $('#toggle-translation-panel').onclick = run(async () => { setTranslationPanel(true); await setPage('workspace'); }); $('#translation-panel-close').onclick = () => setTranslationPanel(false);
  for (const id of ['translation-settings','ai-settings']) $('#'+id).onclick = run(openSettings);
  $('#translation-ai').onclick = run(() => setPage('ai'));
  $('#translate-run').onclick = run(translateText);
  $('#translate-from').onchange = run(saveToolLanguages); $('#translate-to').onchange = run(saveToolLanguages);
  $('#translate-input').oninput = () => { $('#translate-input-count').textContent = $('#translate-input').value.length + ' 字';invalidateToolTranslation(); };
  $('#translate-input').onkeydown = run(event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); return translateText(); } });
  $('#swap-languages').onclick = run(async () => { const from = $('#translate-from').value, to = $('#translate-to').value; $('#translate-from').value = to; $('#translate-to').value = from === 'auto' ? (to === 'zh' ? 'en' : 'zh') : from;await saveToolLanguages(); });
  $('#translate-clear').onclick = () => { $('#translate-input').value = ''; $('#translate-input-count').textContent = '0 字';invalidateToolTranslation(); };
  $('#copy-translation').onclick = run(() => copy(translationOutput)); $('#reply-add').onclick = run(() => replyModal());
  $('#reply-list').onclick = run(event => {
    const edit = event.target.closest('[data-edit-reply]'); if (edit) return replyModal(edit.dataset.editReply);
    const copyButton = event.target.closest('[data-copy-reply]'); if (copyButton) { const reply = state.quickReplies.find(item => item.id === copyButton.dataset.copyReply); if (reply) return copy(reply.text); }
    const fill = event.target.closest('[data-fill-reply]'); if (fill) { const reply = state.quickReplies.find(item => item.id === fill.dataset.fillReply); if (reply) return fillDraft(reply.text); }
    const remove = event.target.closest('[data-delete-reply]'); if (remove) { const reply = state.quickReplies.find(item => item.id === remove.dataset.deleteReply); if (reply) return confirmAction('删除快捷回复',`确定删除“${reply.title}”？`,async ({closeIfCurrent}) => { await mutate('deleteQuickReply',{id:reply.id}); closeIfCurrent(); },{label:'删除',danger:true}); }
  });
  $('#ai-close-panel').onclick = run(() => setPage('workspace'));
  $('#ai-clear').onclick = run(() => confirmAction('清空对话','确定清空 AI 助手的本地对话历史？',async ({closeIfCurrent}) => { await invoke('saveAIHistory',{messages:[]}); aiHistory = []; aiLoaded = true; renderAIMessages(); closeIfCurrent(); },{label:'清空对话',danger:true}));
  $('#ai-cancel').onclick = run(async () => { if (aiRequestId) { aiCancelled = true; await invoke('cancelAI',{requestId:aiRequestId}); } });
  $('#ai-form').onsubmit = run(event => { event.preventDefault(); return sendAIMessage(); });
  $('#ai-input').onkeydown = event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); $('#ai-form').requestSubmit(); } };
  $('#ai-messages').onclick = run(event => {
    const prompt = event.target.closest('[data-ai-prompt]'); if (prompt) { $('#ai-input').value = prompt.dataset.aiPrompt; $('#ai-input').focus(); }
    const reask = event.target.closest('[data-reask-ai]'); if (reask) { $('#ai-input').value = aiHistory[Number(reask.dataset.reaskAi)]?.content || ''; $('#ai-input').focus(); }
    const copyButton = event.target.closest('[data-copy-ai]'); if (copyButton) return copy(aiHistory[Number(copyButton.dataset.copyAi)]?.content || '');
    const fill = event.target.closest('[data-fill-ai]'); if (fill) return fillDraft(aiHistory[Number(fill.dataset.fillAi)]?.content || '');
    const remove = event.target.closest('[data-delete-ai]'); if (remove) return confirmAction('删除本条问答','确定删除这条问题和对应回答？',async ({closeIfCurrent}) => { await invoke('deleteAIHistory',{index:Number(remove.dataset.deleteAi)}); await loadAIHistory(); closeIfCurrent(); },{label:'删除问答',danger:true});
  });
  $('#settings-form').oninput = event => {
    if(event.target.id!=='setting-locale'){settingsDirty=true;settingsEditRevision++;}
    serviceSettings.handleInput(event);
  };
  $('#setting-auto-launch').onchange=()=>{autoLaunchTouched=true;};
  $('#setting-locale').onchange=run(async()=>{
    const control=$('#setting-locale'),locale=control.value;control.disabled=true;
    try{
      const saved=await invoke('setLocale',{locale});
      if(saved?.settings?.locale!==locale)throw new Error('语言设置未确认保存');
      state.settings.locale=locale;control.value=locale;
      $('#locale-save-status').textContent=t('保存成功，重启后生效');$('#locale-save-status').hidden=false;
    }catch(error){control.value=state.settings.locale||'zh-CN';throw error;}
    finally{control.disabled=false;}
  });
  serviceSettings.bind();
  $('#settings-form').onsubmit = run(async event => {
    event.preventDefault(); if (!event.currentTarget.reportValidity()) return; serviceSettings.assertCanSave(); $('#settings-save').disabled = true;
    const submittedRevision=settingsEditRevision;
    try {
      const closeMode=$('#setting-client-close-type').value;
      const settings = {...window.FreeSettingsIntent.autoLaunchPatch({touched:autoLaunchTouched,checked:$('#setting-auto-launch').checked,persisted:!!state.settings.autoLaunch}),theme:$('#setting-theme').value,layout:$('#setting-layout').value,helperStyle:$('#setting-helper-style').value,clientShowType:Number($('#setting-client-show-type').value),...(closeMode==='legacy'?{}:{clientCloseType:Number(closeMode)}),spellcheck:$('#setting-spellcheck').checked,voice:serviceSettings.read('voice'),translation:serviceSettings.read('translation'),ai:serviceSettings.read('ai')};
      for (const [id,key] of [['setting-history','historyTranslation'],['setting-double-input','doubleInput'],['setting-remove-endpoint','removeEndpoint'],['setting-start-minimized','startMinimized'],['setting-hardware-acceleration','hardwareAcceleration']]) settings[key] = $('#'+id).checked;
      settings.tgChinese = $('#setting-tg-chinese-on').checked;
      await mutate('saveSettings',settings);
      if(settingsEditRevision===submittedRevision){
        settingsDirty=false;fillSettings(true);
        toast('设置已保存；启动和硬件加速项在下次启动生效');
      }
      else{settingsDirty=true;toast('设置已保存；保存期间的新改动仍未保存。');}
    } finally { $('#settings-save').disabled = false; }
  });
  $('#export-config').onclick = run(async () => { const result = await invoke('exportConfig'); if (!result.cancelled) toast('配置已导出' + (result.path ? '：'+result.path : '')); });
  $('#clear-translation-cache').onclick = run(() => confirmAction('清空翻译缓存','仅清除本地翻译缓存，账号和聊天平台原始数据保留。',async ({closeIfCurrent}) => { const result=await invoke('clearTranslationCache'); closeIfCurrent(); toast(result.pendingPageCount?`本地翻译缓存已清空；${result.pendingPageCount}个网页未就绪或已跳转，页面译文尚未确认清除。`:'翻译缓存已清空'); },{label:'清空缓存'}));
  for(const id of ['account-context-menu','account-context-submenu']) {
    const panel=$('#'+id);panel.oncontextmenu=event=>event.preventDefault();
    panel.onpointerover=event=>{if(id==='account-context-menu'){if(event.target.closest('#menu-local-more'))showContextSubmenu();else if(event.target.closest('[role=menuitem]'))hideContextSubmenu();}};
  }
  document.addEventListener('pointerdown',event=>{if(contextMenu&&!event.target.closest('#account-context-menu,#account-context-submenu'))closeContextMenu();},true);
  document.addEventListener('keydown',event=>{
    if(!contextMenu)return;
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeContextMenu(true,true);return;}
    if(event.key==='Tab'){closeContextMenu();return;}
    const active=document.activeElement,submenu=$('#account-context-submenu');
    if(event.key==='ArrowRight'&&active?.id==='menu-local-more'){event.preventDefault();showContextSubmenu(true);return;}
    if(event.key==='ArrowLeft'&&!submenu.hidden&&submenu.contains(active)){event.preventDefault();hideContextSubmenu();$('#menu-local-more')?.focus();return;}
    if(active?.matches('select'))return;
    if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
      event.preventDefault();const panel=!submenu.hidden&&submenu.contains(active)?submenu:$('#account-context-menu'),items=$$('[role=menuitem]:not(:disabled)',panel);if(!items.length)return;
      let index=items.indexOf(active);index=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowUp'?-1:1)+items.length)%items.length;items[index].focus({preventScroll:true});items[index].scrollIntoView({block:'nearest'});
    }
  },true);
  addEventListener('blur',()=>closeContextMenu());
  $('#modal-close').onclick = closeModal;
  $('#modal').addEventListener('cancel',event => { event.preventDefault(); closeModal(); });
  $('#modal').addEventListener('click',event => { if (event.target === $('#modal')) { const rect = $('#modal').getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeModal(); } });
  new ResizeObserver(scheduleView).observe($('#guest-area')); addEventListener('resize',()=>{closeContextMenu(false);scheduleView();}); document.addEventListener('visibilitychange',scheduleView); systemTheme.addEventListener('change',applyTheme);
}


async function start() {
  $('#translate-from').innerHTML = languageOptions('auto');
  $('#translate-to').innerHTML = languageOptions('zh',false);
  $('#outgoing-to').innerHTML = languageOptions('en',false);
  resetPlatformFilters();
  setupEvents();
  renderAIMessages();
  try {
    if (!window.free?.onState || !window.free?.onView) throw new Error('本地应用连接不可用，请使用项目启动命令运行，不能直接用浏览器打开 HTML。');
    window.free.onState(updateState);
    window.free.onSignalUpdate?.(update=>{state.runtime.signalUpdate=update;renderSignalUpdate();});
    window.free.onAppUpdate?.(update=>{state.runtime.appUpdate=update;renderAppUpdate();});
    window.free.onAI?.(event => { if (event.requestId !== aiRequestId || !aiLoading) return; if (event.stage === 'delta') { aiStreamText = typeof event.text === 'string' ? event.text : aiStreamText + (event.delta || ''); renderAIMessages(); } });
    window.free.onSmartReplyResult?.(result=>retainSmartReplyResult(result));
    window.free.onChat?.(event => { handleChatEvent(event).catch(error => toast(errorMessage(error),true)); });
    window.free.onNotice?.(event => { if(event?.type==='app-error'){toast('本地操作失败：'+(typeof event.error==='string'?event.error.slice(0,2000):'未知错误'),true);return;} });
    window.free.onView(view => {
      if(view.accountId&&Object.hasOwn(view,'nativeUnread')){state.runtime.nativeUnread??={};if(view.nativeUnread)state.runtime.nativeUnread[view.accountId]=view.nativeUnread;else delete state.runtime.nativeUnread[view.accountId];}
      if(view.accountId&&view.accountState){state.runtime.accountStates??={};state.runtime.accountStates[view.accountId]=view.accountState;}
      if(view.accountId&&(view.accountState||Object.hasOwn(view,'nativeUnread')))scheduleAccountIndicators(view.accountId,updateNewMessageCount(view.accountId,displayUnreadCount(view.accountId)));
      if (view.kind==='unread' || view.accountId && view.accountId !== state.selectedId) return;
      recoverChatIdentityNotice(view);
      if(Object.hasOwn(view,'conversationKey')&&view.conversationKey!==currentView.conversationKey&&blockedChatAction?.scope!=='status')blockedChatAction=null;
      if(contextMenu?.backgroundId===state.selectedId && contextMenu.covered && contextMenu.backgroundViewId!==undefined && (Object.hasOwn(view,'viewId')&&view.viewId!==contextMenu.backgroundViewId || view.url&&view.url!==contextMenu.backgroundURL || Object.hasOwn(view,'navigationRevision')&&view.navigationRevision!==contextMenu.backgroundRevision)) closeContextMenu();
      if(!Object.hasOwn(view,'selection')&&!renderChanged('selected-view',[state.selectedId,view]))return;
      const documentChanged=['viewId','navigationRevision'].some(key=>Object.hasOwn(view,key)&&view[key]!==currentView[key]);
      if(documentChanged&&blockedChatAction?.scope==='status')blockedChatAction=null;
      currentView = {...currentView,...view,...(documentChanged&&!Object.hasOwn(view,'telegramLocalization')?{telegramLocalization:null}:{})};
      microphonePermissions.refresh();
      if (view.url) $('#browser-address').textContent = view.url;
      if (view.kind === 'native') $('#browser-page-title').textContent = view.conversationTitle || selectedAccount()?.name || 'Signal';
      else if (view.title) $('#browser-page-title').textContent = view.title;
      if (Object.hasOwn(view,'error')) {
        const notice = view.error || (view.signal?.displaySlow ? 'Signal 窗口响应较慢，可以切换账号，或右键标签重新启动 Signal。' : '');
        $('#view-error').textContent = notice; $('#view-error').hidden = !notice; scheduleView();
      }
      $('#guest-loading').hidden = !view.loading;
      renderSelectedAccount();
      if (view.selection) {
        setTranslationPanel(true);
        invalidateToolTranslation();
        $('#translate-input').value = view.selection;
        $('#translate-input-count').textContent = `${view.selection.length} 字`;
      }
    });
    updateState(await invoke('getState'));
    activePlatformFamily = state.currentPlatform || 'all'; renderAccounts();
    await syncView();
  } catch (error) {
    $('#connection-status').textContent = '连接异常';
    $('#platform-grid').innerHTML = ui`<div class="empty-state"><div class="empty-symbol">ⓘ</div><h3>工作台尚未就绪</h3><p>${escapeHTML(errorMessage(error))}</p></div>`;
    toast(errorMessage(error),true);
  }
}

start();
