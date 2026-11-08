'use strict';
(function(root){
  const instances=new WeakMap();
  const arrow='<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="m4 2 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function initialize({translate=value=>value,onLayout=()=>{},document=root.document,window=root}={}){
    const sidebar=document?.querySelector('.sidebar');
    if(!sidebar)throw new Error('平台侧栏尚未就绪');
    if(typeof translate!=='function'||typeof onLayout!=='function')throw new TypeError('侧栏回调无效');
    if(instances.has(sidebar))return instances.get(sidebar);
    if(document.getElementById('sidebar-toggle'))throw new Error('侧栏收缩按钮标识已被占用');
    let expanded=false,disposed=false;
    const button=document.createElement('button');button.id='sidebar-toggle';button.type='button';button.className='sidebar-rail-toggle';
    button.setAttribute('data-testid','sidebar-toggle');button.innerHTML=arrow;
    if(!sidebar.id)sidebar.id='platform-sidebar';
    button.setAttribute('aria-controls',sidebar.id);sidebar.append(button);
    const notify=()=>{if(!disposed)onLayout();};
    function render(){
      sidebar.classList.toggle('sidebar-expanded',expanded);
      const label=translate(expanded?'收起平台导航':'展开平台导航');
      button.setAttribute('aria-expanded',String(expanded));button.setAttribute('aria-label',label);button.title=label;
    }
    function setExpanded(value){
      if(typeof value!=='boolean')throw new TypeError('侧栏展开状态必须为布尔值');
      if(disposed)return;
      const changed=expanded!==value;expanded=value;render();if(changed)notify();
    }
    function click(event){event.preventDefault();event.stopPropagation();setExpanded(!expanded);}
    function transition(event){if(event.target===sidebar&&event.propertyName==='width')notify();}
    // A native button already maps Enter/Space to one click. Do not add a
    // second keyboard handler that would toggle twice or forward a send key.
    button.addEventListener('click',click);sidebar.addEventListener('transitionend',transition);window.addEventListener('resize',notify);
    const controller={
      setExpanded,
      refresh:render,
      get expanded(){return expanded;},
      destroy(){
        if(disposed)return;
        button.removeEventListener('click',click);sidebar.removeEventListener('transitionend',transition);window.removeEventListener('resize',notify);
        button.remove();sidebar.classList.remove('sidebar-expanded');instances.delete(sidebar);disposed=true;onLayout();
      }
    };
    instances.set(sidebar,controller);render();return controller;
  }
  const api={initialize};if(typeof module==='object'&&module.exports)module.exports=api;else root.FreeSidebar=api;
})(globalThis);
