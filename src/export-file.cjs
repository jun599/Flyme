'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {renameFileSync}=require('./atomic-file.cjs');

// The native save dialog owns the destination. A failed or stale export must
// leave an existing file intact, including when the account changes mid-write.
async function atomicExportFile({filePath,bytes,validate,isCurrent}) {
  if(typeof filePath!=='string'||!filePath||!Buffer.isBuffer(bytes)||typeof validate!=='function'||typeof isCurrent!=='function')throw new Error('导出保存参数无效');
  const target=path.resolve(filePath),temporary=path.join(path.dirname(target),'.free-export-'+randomUUID()+'.tmp');
  let handle;
  try {
    if(await validate()!==true||isCurrent()!==true)throw new Error('导出账号或网页已变化，请重新打开导出');
    handle=await fs.promises.open(temporary,'wx',0o600);
    await handle.writeFile(bytes);
    await handle.sync();
    await handle.close();handle=null;
    if(await validate()!==true||isCurrent()!==true)throw new Error('导出账号或网页已变化，请重新打开导出');
    // No asynchronous operation between the final scope check and replacement.
    renameFileSync(temporary,target);
    return {saved:true};
  } finally {
    if(handle)await handle.close().catch(()=>{});
    try{fs.unlinkSync(temporary);}catch(error){if(error.code!=='ENOENT')throw error;}
  }
}
module.exports={atomicExportFile};
