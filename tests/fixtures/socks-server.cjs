'use strict';
const net=require('node:net');
// A real bounded TCP SOCKS5 server used only with public fixture credentials
// and explicitly supplied local destinations; never a real proxy account.
async function socksServer({username='',password='',mapHost=host=>host}={}){
  const sockets=new Set(),events=[];
  const server=net.createServer(socket=>{
    sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});
    let buffer=Buffer.alloc(0),state='hello',upstream=null;
    const consume=size=>{const value=buffer.subarray(0,size);buffer=buffer.subarray(size);return value;};
    const read=chunk=>{
      buffer=Buffer.concat([buffer,chunk]);
      for(;;){
        if(state==='hello'){
          if(buffer.length<2||buffer.length<2+buffer[1])return;
          const packet=consume(2+buffer[1]);if(packet[0]!==5){socket.destroy();return;}
          const method=username||password?2:0;
          if(!packet.subarray(2).includes(method)){socket.end(Buffer.from([5,255]));return;}
          socket.write(Buffer.from([5,method]));state=method===2?'auth':'connect';
        }else if(state==='auth'){
          if(buffer.length<2||buffer.length<3+buffer[1])return;
          const size=3+buffer[1]+buffer[2+buffer[1]];if(buffer.length<size)return;
          const packet=consume(size),user=packet.subarray(2,2+packet[1]).toString(),pass=packet.subarray(3+packet[1]).toString();
          const accepted=packet[0]===1&&user===username&&pass===password;events.push({type:'auth',accepted});socket.write(Buffer.from([1,accepted?0:1]));
          if(!accepted){socket.end();return;}state='connect';
        }else if(state==='connect'){
          if(buffer.length<5)return;
          const atyp=buffer[3],hostSize=atyp===1?4:atyp===3?1+buffer[4]:atyp===4?16:0;
          if(!hostSize){socket.destroy();return;}if(buffer.length<6+hostSize)return;
          const packet=consume(6+hostSize);let host;
          if(atyp===3)host=packet.subarray(5,5+packet[4]).toString();
          else if(atyp===1)host=[...packet.subarray(4,8)].join('.');
          else host=Array.from({length:8},(_,i)=>packet.readUInt16BE(4+i*2).toString(16)).join(':');
          const port=packet.readUInt16BE(4+hostSize);events.push({type:'connect',host,port,atyp});
          state='connecting';socket.pause();
          let destination;try{destination=mapHost(host);}catch{socket.destroy();return;}
          upstream=net.connect({host:destination,port});sockets.add(upstream);upstream.on('close',()=>sockets.delete(upstream));
          upstream.on('error',()=>{socket.end(Buffer.from([5,5,0,1,127,0,0,1,0,0]));});
          upstream.once('connect',()=>{socket.write(Buffer.from([5,0,0,1,127,0,0,1,0,0]));socket.off('data',read);if(buffer.length)upstream.write(buffer);buffer=Buffer.alloc(0);socket.pipe(upstream);upstream.pipe(socket);socket.resume();});
          socket.once('close',()=>upstream.destroy());return;
        }else return;
      }
    };
    socket.on('data',read);
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  return {port:server.address().port,events,close:async()=>{for(const socket of sockets)socket.destroy();await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}};
}
module.exports={socksServer};
