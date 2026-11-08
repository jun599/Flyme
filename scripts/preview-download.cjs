'use strict';
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {version}=require('../package.json');
const root=path.resolve(__dirname,'../release/free-download-'+version+'/public');
const latest=JSON.parse(fs.readFileSync(path.join(root,'latest.json'),'utf8'));
const files=new Map([['/','index.html'],['/index.html','index.html'],['/latest.json','latest.json'],['/'+latest.url,latest.url],['/'+latest.url+'.sha256',latest.url+'.sha256']]);
http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  const file=files.get(pathname);
  if (!file) {res.writeHead(404);res.end('Not found');return;}
  res.setHeader('Content-Type',file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.json')?'application/json':file.endsWith('.zip')?'application/zip':file.endsWith('.exe')?'application/octet-stream':'text/plain');
  res.setHeader('Content-Length',fs.statSync(path.join(root,file)).size);
  res.setHeader('Cache-Control','no-store');
  if (/\.(zip|exe)$/.test(file)) res.setHeader('Content-Disposition','attachment; filename="'+path.basename(file)+'"');
  if (req.method==='HEAD') {res.end();return;}
  const stream=fs.createReadStream(path.join(root,file));
  stream.on('error',()=>res.destroy());
  res.on('close',()=>stream.destroy());
  stream.pipe(res);
}).listen(Number(process.argv[2]||18741),'127.0.0.1',function(){console.log('http://127.0.0.1:'+this.address().port+'/');});
