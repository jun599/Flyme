'use strict';

const accountActions = new Set(['menu-refresh','menu-edit','menu-suspend','menu-remove','menu-home','menu-reload-all','menu-close-all','menu-ip','menu-logs','menu-toggle-translations','menu-zoom-in','menu-zoom-out','menu-zoom-reset','menu-back','menu-forward','menu-environment-templates','menu-broadcast','menu-timer','menu-open','menu-up','menu-down','menu-web-tools','menu-diagnostics','menu-manual-translation','menu-smart-reply','menu-manage-groups','menu-group']);
const groupActions = new Set(['group-menu-edit','group-menu-delete']);
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key));
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 400 && !/[\x00-\x1f\x7f]/.test(value);

function createNativeContextMenus({Menu,getWindow,getState,canPopup}) {
  let active = null;
  function close({serial} = {}) {
    if (!active || serial !== undefined && active.serial !== serial) return {closed:false};
    const previous = active;
    previous.choice = null;
    previous.menu.closePopup(previous.window);
    previous.finish();
    return {closed:true};
  }
  function popup(input) {
    if (!exact(input,['kind','id','platform','selectedId','serial','x','y','items']) ||
        !['account','group'].includes(input.kind) || !text(input.id) || !text(input.platform) || !text(input.selectedId) ||
        !Number.isSafeInteger(input.serial) || input.serial < 1 || !Number.isFinite(input.x) || !Number.isFinite(input.y)) throw new Error('原生菜单参数无效');
    const window = getWindow();
    const current = () => {
      const state = getState(), selected = state.accounts.find(account => account.id === input.selectedId);
      if (!window || window.isDestroyed() || window !== getWindow() || !window.isVisible() || window.isMinimized() ||
          !canPopup() || state.selectedId !== input.selectedId || selected?.platform !== 'signal' || selected.isOff) return false;
      return input.kind === 'account'
        ? state.accounts.some(account => account.id === input.id && account.platform === input.platform)
        : input.id !== 'default' && state.groups.some(group => group.id === input.id && (!group.platform || group.platform === input.platform));
    };
    if (!current()) throw new Error('当前账号已变化，请重新打开菜单');
    const actions = input.kind === 'account' ? accountActions : groupActions;
    let count = 0, record;
    const convert = (items, depth = 0) => {
      if (!Array.isArray(items) || !items.length || depth > 2) throw new Error('原生菜单项目无效');
      return items.map(item => {
        if (++count > 1000) throw new Error('原生菜单项目过多');
        if (exact(item,['type']) && item.type === 'separator') return {type:'separator'};
        if (exact(item,['label','submenu']) && text(item.label)) return {label:item.label.replace(/&/g,'&&'),submenu:convert(item.submenu,depth+1)};
        const group = item?.id === 'menu-group';
        if (!exact(item,group?['id','label','enabled','value']:['id','label','enabled']) || !actions.has(item.id) || !text(item.label) || typeof item.enabled !== 'boolean' ||
            group && (!text(item.value) || !getState().groups.some(entry => entry.id === item.value && (!entry.platform || entry.platform === input.platform)))) throw new Error('原生菜单项目无效');
        return {label:item.label.replace(/&/g,'&&'),enabled:item.enabled,click:() => {
          if (item.enabled && current()) record.choice = {id:item.id,...(group?{value:item.value}:{})};
        }};
      });
    };
    const template = convert(input.items);
    close();
    return new Promise((resolve,reject) => {
      let finished = false;
      record = {serial:input.serial,window,menu:Menu.buildFromTemplate(template),choice:null,finish() {
        if (finished) return;
        finished = true;
        if (active === record) active = null;
        resolve(current() ? record.choice : null);
      }};
      active = record;
      const [width,height] = window.getContentSize();
      try { record.menu.popup({window,x:Math.max(0,Math.min(width-1,Math.round(input.x))),y:Math.max(0,Math.min(height-1,Math.round(input.y))),callback:record.finish}); }
      catch (error) { active = null; finished = true; reject(error); }
    });
  }
  return {popup,close};
}

module.exports = {createNativeContextMenus};
