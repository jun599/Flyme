'use strict';
const fs=require('node:fs');
const retryDelays=[20,40,80],waitCell=new Int32Array(new SharedArrayBuffer(4));

// Windows can briefly reject replacement while both files remain.
// Retry the same native rename only; never remove/copy over the old target.
function renameFileSync(source,target) {
  for(let attempt=0;;attempt++) {
    try{return fs.renameSync(source,target);}
    catch(error) {
      if(process.platform!=='win32'||!['EPERM','EACCES','EBUSY'].includes(error.code)||attempt>=retryDelays.length)throw error;
      Atomics.wait(waitCell,0,0,retryDelays[attempt]);
    }
  }
}
module.exports={renameFileSync};
