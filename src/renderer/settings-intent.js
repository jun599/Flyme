'use strict';
(function(root){
  function autoLaunchPatch({touched,checked,persisted}){
    if([touched,checked,persisted].some(value=>typeof value!=='boolean'))throw new TypeError('自动启动控件状态无效');
    return touched&&checked!==persisted?{autoLaunch:checked}:{};
  }
  const api={autoLaunchPatch};if(typeof module==='object'&&module.exports)module.exports=api;else root.FreeSettingsIntent=api;
})(globalThis);
