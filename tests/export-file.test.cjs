'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {atomicExportFile}=require('../src/export-file.cjs');
function fixture(t){const directory=fs.mkdtempSync(path.join(os.tmpdir(),'free-export-file-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));return {directory,filePath:path.join(directory,'contacts.csv')};}
test('CSV is completely written before replacing a selected file',async t=>{
  const {directory,filePath}=fixture(t);fs.writeFileSync(filePath,'previous');let checks=0;
  const result=await atomicExportFile({filePath,bytes:Buffer.from('\uFEFF昵称,手机号,所在群组\r\nAlice,"123",'),validate:async()=>{checks++;assert.equal(fs.readFileSync(filePath,'utf8'),'previous');return true;},isCurrent:()=>true});
  assert.deepEqual(result,{saved:true});assert.equal(checks,2);assert.ok(fs.readFileSync(filePath,'utf8').startsWith('\uFEFF昵称'));assert.deepEqual(fs.readdirSync(directory),['contacts.csv']);
});
test('owner change during write preserves the existing destination and removes only its temporary file',async t=>{
  const {directory,filePath}=fixture(t);fs.writeFileSync(filePath,'previous');fs.writeFileSync(path.join(directory,'unrelated.txt'),'keep');let checks=0;
  await assert.rejects(atomicExportFile({filePath,bytes:Buffer.from('new'),validate:async()=>++checks===1,isCurrent:()=>true}),/已变化/);
  assert.equal(fs.readFileSync(filePath,'utf8'),'previous');assert.equal(fs.readFileSync(path.join(directory,'unrelated.txt'),'utf8'),'keep');assert.deepEqual(fs.readdirSync(directory).sort(),['contacts.csv','unrelated.txt']);
});
test('synchronous invalidation after async verification prevents replacement',async t=>{
  const {directory,filePath}=fixture(t);fs.writeFileSync(filePath,'previous');let checks=0;
  await assert.rejects(atomicExportFile({filePath,bytes:Buffer.from('new'),validate:async()=>true,isCurrent:()=>++checks===1}),/已变化/);
  assert.equal(fs.readFileSync(filePath,'utf8'),'previous');assert.deepEqual(fs.readdirSync(directory),['contacts.csv']);
});
test('rename failure and pre-save validation failure cannot report success or leave partial output',async t=>{
  const {directory,filePath}=fixture(t);fs.mkdirSync(filePath);
  await assert.rejects(atomicExportFile({filePath,bytes:Buffer.from('new'),validate:async()=>true,isCurrent:()=>true}));
  assert.deepEqual(fs.readdirSync(directory),['contacts.csv']);
  await assert.rejects(atomicExportFile({filePath:path.join(directory,'absent.csv'),bytes:Buffer.from('new'),validate:async()=>{throw new Error('scope rejected');},isCurrent:()=>true}),/scope rejected/);
  assert.deepEqual(fs.readdirSync(directory),['contacts.csv']);
});
