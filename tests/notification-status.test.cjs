'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../src/renderer/app.js'),'utf8');
const index=fs.readFileSync(require.resolve('../src/renderer/index.html'),'utf8');
const preload=fs.readFileSync(require.resolve('../src/preload.cjs'),'utf8');
test('退役Flyme通知与声音入口，同时保留本地数据、语音翻译及实际错误通道',()=>{
  assert.doesNotMatch(index,/setting-message-notice|setting-message-sound|system-notification-card/);
  assert.doesNotMatch(source,/playMessageSound|messageSoundAudio|setMessageNotice|notificationFailure|onNotificationStatus/);
  assert.doesNotMatch(preload,/notification-status/);
  for(const id of ['local-data-card','clear-translation-cache','export-config','setting-voice-enabled'])assert.ok(index.includes('id="'+id+'"'),id);
  assert.match(source,/onNotice.*app-error/);assert.match(preload,/onNotice:callback=>subscribe\('free:notice',callback\)/);
});
