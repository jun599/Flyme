'use strict';
// Unit-only IDB event/transaction model. Real Chromium IDB is separately tested
// by the Electron capacity flow; this fixture never claims disk persistence.
function createActivityIDB(){
  const databases=new Map(),control={databases,failWrites:false,failOpen:false};
  control.open=name=>{
    const request={};queueMicrotask(()=>{
      if(control.failOpen){request.error=Error('open failed');request.onerror?.();return;}
      let database=databases.get(name),fresh=!database;
      if(!database){database={name,rows:new Map(),closed:false};databases.set(name,database);}
      const db={createObjectStore(){},close(){database.closed=true;},transaction(){
        if(database.closed)throw Error('closed');
        const staged=new Map();let pending=0,aborted=false,completed=false;
        const request=(operation,value,key)=>{
          const result={};pending++;queueMicrotask(()=>{
            if(aborted)return;
            if(operation!=='get'&&control.failWrites){transaction.error=Error('disk failure');transaction.abort();return;}
            if(operation==='add'&&(staged.has(key)||database.rows.has(key))){
              result.error={name:'ConstraintError'};let prevented=false;
              result.onerror?.({preventDefault(){prevented=true;},stopPropagation(){}});
              if(!prevented){transaction.abort();return;}
            }else{
              if(operation==='get')result.result=staged.has(key)?staged.get(key):database.rows.get(key);
              else{staged.set(key,value);result.result=key;}
              result.onsuccess?.();
            }
            pending--;if(!pending)queueMicrotask(()=>{if(aborted||completed||pending)return;for(const [key,value]of staged)database.rows.set(key,value);completed=true;transaction.oncomplete?.();});
          });return result;
        };
        const transaction={error:null,abort(){if(aborted||completed)return;aborted=true;transaction.error ||= Error('aborted');queueMicrotask(()=>transaction.onabort?.());},objectStore(){return {add:(value,key)=>request('add',value,key),put:(value,key)=>request('put',value,key),get:key=>request('get',undefined,key)};}};return transaction;
      }};
      request.result=db;if(fresh)request.onupgradeneeded?.();request.onsuccess?.();
    });return request;
  };
  control.listDatabases=async()=>[...databases.keys()].map(name=>({name,version:1}));
  control.deleteDatabase=name=>{const request={};queueMicrotask(()=>{databases.delete(name);request.onsuccess?.();});return request;};
  return control;
}
function createActivityLocks(){
  const held=new Set();
  return {held,request:async(name,options,callback)=>{
    if(!options?.ifAvailable)throw Error('Unit locks support only non-waiting ownership');
    if(held.has(name))return callback(null);
    held.add(name);try{return await callback({name});}finally{held.delete(name);}
  }};
}
module.exports={createActivityIDB,createActivityLocks};
