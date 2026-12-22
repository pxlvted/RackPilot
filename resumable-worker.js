// A worker has one sequential Python request in flight. Retain its last
// reply until the next request acknowledges it, including across SSH loss.
module.exports=function resumableWorker(p,training=false){
 const solo=training?require('./solo-training')(p):null
 let autonomous=false
 let current,expiry,sequence=0,reply='',output='',closed=false
 function send(stream){
  if(stream)require('./bandwidth').write(stream,reply,undefined,()=>current===stream&&!closed).catch(()=>stream.destroy())
 }
 function stop(){
  closed=true
  clearTimeout(expiry)
  if(p.exitCode===null)p.kill()
 }
 if(!solo)p.stdout.setEncoding('utf8').on('data',chunk=>{
  output+=chunk
  if(output.length>16000000)return stop()
  if(!output.endsWith('\n'))return
  reply=output
  output=''
  send(current)
 })
 function attach(stream){
  if(closed)return stream.end('{"error":"Worker disconnected"}\n')
  clearTimeout(expiry)
  const previous=current
  current=stream
  previous?.end()
  let input=''
  stream.setEncoding('utf8')
  stream.on('close',()=>{
   if(current!==stream||closed)return
   current=null
   function expire(){
    if(solo?.busy())expiry=setTimeout(expire,3600000)
    else stop()
   }
   expiry=setTimeout(expire,autonomous?3600000:120000)
  })
  stream.on('data',chunk=>{
   if(current!==stream||closed)return
   input+=chunk
   if(input.length>16000000)return stop()
   if(!input.endsWith('\n'))return
   const line=input
   input=''
   if(line==='end\n')return stop()
   const split=line.indexOf(' '),id=Number(line.slice(0,split))
   if(split<1||!Number.isSafeInteger(id)||id<1)return stop()
   if(id===sequence){
    if(reply)send(stream)
    return
   }
   if(id!==sequence+1||(sequence&&!reply))return stop()
   sequence=id
   reply=''
   if(!solo)return p.stdin.write(line.slice(split+1))
   async function respond(){
    try{
     const message=JSON.parse(line.slice(split+1))
     if(message.op==='solo')autonomous=true
     reply=JSON.stringify(await solo.request(message))+'\n'
    }catch(e){reply=JSON.stringify({error:e.message})+'\n'}
    if(!closed)send(current)
   }
   respond()
  })
  stream.write(JSON.stringify({attached:true,solo:!!solo})+'\n')
 }
 function finish(error){
  closed=true
  clearTimeout(expiry)
  if(error&&current&&!current.destroyed)current.stderr.write(error)
  current?.end()
 }
 return {attach,finish}
}
