'use strict';
(function(root){
  // Authored vector paths follow the existing controls' meaning and the
  // reference silhouettes. They are not recovered original Free SVG assets.
  const shapes=Object.freeze({
    home:'<path d="M3 10.5 12 3l9 7.5M5.5 9v11h13V9M9.5 20v-7h5v7"/>',
    workspace:'<circle cx="12" cy="7.2" r="3.2"/><path d="M5.5 20v-2.2a6.5 6.5 0 0 1 13 0V20Z"/>',
    replies:'<rect x="4" y="3.5" width="16" height="17" rx="1"/><path d="M7.5 8h9M7.5 12h9M7.5 16h9"/>',
    ai:'<path d="m12 2.5 2.6 6.9 6.9 2.6-6.9 2.6-2.6 6.9-2.6-6.9L2.5 12l6.9-2.6Z"/>',
    settings:'<path d="m9.5 3-.5 2-1.7 1-2-.5-2 3.5 1.5 1.5v2L3.3 14l2 3.5 2-.5 1.7 1 .5 2h4l.5-2 1.7-1 2 .5 2-3.5-1.5-1.5v-2L19.7 9l-2-3.5-2 .5-1.7-1-.5-2Z"/><circle cx="11.5" cy="11.5" r="3"/>',
    about:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7v.2"/>',
    restart:'<path d="M20 9a8 8 0 1 0-.6 7.2M20 3v6h-6"/>',
    more:'<g fill="currentColor" stroke="none"><circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/></g>',
    close:'<path d="m6 6 12 12M18 6 6 18"/>',
    plus:'<path d="M12 4v16M4 12h16"/>'
  });
  function icon(name){
    if(!Object.hasOwn(shapes,name))throw new TypeError('未知界面图标');
    return `<svg class="ui-icon" data-free-ui-icon="${name}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="${name==='close'?'2':'1.8'}" stroke-linecap="round" stroke-linejoin="round">${shapes[name]}</svg>`;
  }
  const navigation=Object.freeze(['home','workspace','replies','ai','settings','about']);
  const headers=Object.freeze([
    ['.header-tools [data-window="restart"]','restart','◌'],
    ['.header-tools [data-page="settings"]','settings','⚙'],
    ['.header-tools [data-page="about"]','about','ⓘ']
  ]);
  function decorate(document=root.document){
    if(!document||typeof document.querySelectorAll!=='function')throw new TypeError('界面图标需要文档');
    let updated=0;
    for(const name of navigation)for(const element of document.querySelectorAll(`.sidebar .nav-item[data-page="${name}"] > .nav-icon`)){
      if(element.querySelector(`svg[data-free-ui-icon="${name}"]`))continue;
      element.innerHTML=icon(name);updated++;
    }
    for(const [selector,name,glyph]of headers)for(const button of document.querySelectorAll(selector)){
      if(button.querySelector(`svg[data-free-ui-icon="${name}"]`))continue;
      for(const child of [...button.childNodes])if(child.nodeType===3&&child.textContent.trim()===glyph)child.remove();
      button.insertAdjacentHTML('afterbegin',icon(name));updated++;
    }
    return updated;
  }
  const api=Object.freeze({icon,decorate});
  if(typeof module==='object'&&module.exports)module.exports=api;else root.FreeUIIcons=api;
})(globalThis);
