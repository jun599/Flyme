'use strict';
const {spawn}=require('node:child_process');
const path=require('node:path');
const {prepare}=require('./prepare-runtime.cjs');
try {
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  const child=spawn(prepare(),[],{cwd:path.resolve(__dirname,'..'),stdio:'ignore',detached:true,env});
  child.on('error',error=>{console.error(error.message);process.exitCode=1;});
  child.unref();
} catch(error) {console.error(error.message);process.exitCode=1;}
