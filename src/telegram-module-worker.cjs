'use strict';
const {parentPort,workerData}=require('node:worker_threads');
const {discoverTelegramContract}=require('./telegram-module-contract.cjs');
try {
  parentPort.postMessage({ok:true,contract:discoverTelegramContract(workerData.source,workerData.kind)});
} catch(error) {
  parentPort.postMessage({ok:false,code:error.code||'TELEGRAM_CONTRACT_UNSUPPORTED',message:error.message});
}
