'use strict';
// Explicit local provenance checks. Original artifacts are not distributed.
// Missing evidence fails normally; this file is excluded from the explicit npm test list.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),evidenceRoot=path.resolve(process.env.FREE_ORIGINAL_EVIDENCE_DIR||path.join(root,'evidence'));
const data=require('../src/renderer/locales.js'),evidence=require('./fixtures/guest-locale-literals.json');
const originalFile=source=>path.join(evidenceRoot,...source.replace(/^evidence\//,'').split('/'));

test('可选原包来源：桌面三语字典源文件 SHA-256 与提取记录一致',()=>{
  const source=fs.readFileSync(originalFile(data.metadata.source));
  assert.equal(crypto.createHash('sha256').update(source).digest('hex'),data.metadata.sha256);
});

test('可选原包来源：聊天固定UI字面量源文件 SHA-256 与提取记录一致',()=>{
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(originalFile(evidence.source))).digest('hex'),evidence.sha256);
});

test('可选原包来源：随包提示音字节与本地原包 WAV 一致',()=>{
  const wave=fs.readFileSync(path.join(root,'src/renderer/assets/message.wav')),originalWave=fs.readFileSync(originalFile('evidence/app/dist/message.wav'));
  assert.deepEqual(wave,originalWave);
});
