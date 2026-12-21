const http=require('node:http'),net=require('node:net')
const {networkInterfaces}=require('node:os')

function gateway(ip,peers,port){
 const host=ip+':'+port,origin='http://'+host,local='127.0.0.1:'+port
 function allowed(req){
  return req.headers.host===host&&peers.check(req.socket.remoteAddress)&&
   (!('origin' in req.headers)||req.headers.origin===origin)
 }
 function upstream(req,extra){
  const headers={host:local,origin:'http://'+local,...extra}
  for(const name of ['cookie','x-rackpilot-user'])if(req.headers[name])headers[name]=req.headers[name]
  return http.request({hostname:'127.0.0.1',port,path:req.url,method:req.method,headers,agent:false})
 }
 const server=http.createServer(async(req,res)=>{
  function fail(status){if(!res.headersSent)res.writeHead(status);res.end()}
  if(!allowed(req)||!/^\/[\w.-]*$/.test(req.url))return fail(403)
  let body
  if(req.method==='POST'){
   if(req.url!=='/api'||req.headers.origin!==origin||req.headers['content-type']!=='application/json')return fail(403)
   try{
    let size=0
    const chunks=[]
    for await(const chunk of req){
     if((size+=chunk.length)>4194304)return fail(413)
     chunks.push(chunk)
    }
    body=Buffer.concat(chunks)
    if(JSON.parse(body.toString())?.op==='auth:setup')return fail(403)
   }catch{return fail(400)}
  }else if(req.method!=='GET')return fail(405)
  const proxy=upstream(req,body?{'content-type':'application/json','content-length':body.length}:{})
  proxy.on('error',()=>fail(502)).on('response',reply=>{
   res.writeHead(reply.statusCode,reply.headers)
   reply.on('error',()=>res.destroy()).pipe(res)
  }).end(body)
 })
 server.on('upgrade',(req,socket,head)=>{
  if(!allowed(req)||req.headers.origin!==origin||req.method!=='GET'||!/^\/ssh\/[\w-]+$/.test(req.url)||
    req.headers.upgrade?.toLowerCase()!=='websocket'||!req.headers['sec-websocket-key'])return socket.destroy()
  const proxy=upstream(req,{connection:'Upgrade',upgrade:'websocket','sec-websocket-version':'13',
   'sec-websocket-key':req.headers['sec-websocket-key']})
  socket.on('error',()=>socket.destroy()).on('close',()=>proxy.destroy())
  proxy.on('error',()=>socket.destroy()).on('response',reply=>{
   reply.resume()
   socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
  }).on('upgrade',(reply,remote,initial)=>{
   remote.on('error',()=>socket.destroy()).on('close',()=>socket.destroy())
   socket.on('close',()=>remote.destroy())
   socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: '+reply.headers['sec-websocket-accept']+'\r\n\r\n')
   socket.write(initial);remote.write(head)
   remote.pipe(socket).pipe(remote)
  }).end()
 })
 return server
}

function start(){
 const peers=new net.BlockList()
 peers.addSubnet('192.168.10.0',24)
 for(const {family,address} of networkInterfaces()['Wi-Fi']||[]){
  if(family!=='IPv4'||!peers.check(address))continue
  gateway(address,peers,3080).on('error',e=>console.error('Dashboard HTTP',address,e.code))
   .listen(3080,address,()=>console.log('http://'+address+':3080'))
 }
}
module.exports={start,gateway}
if(require.main===module){
 const pid=Number(process.argv[2])
 if(!Number.isSafeInteger(pid)||pid<=0)throw Error('Expected controller PID')
 setInterval(()=>{try{process.kill(pid,0)}catch{process.exit(0)}},1000).unref()
 start()
}

