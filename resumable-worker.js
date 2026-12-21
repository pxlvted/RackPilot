// A worker has one sequential Python request in flight. Retain its last
// reply until the next request acknowledges it, including across SSH loss.
module.exports=function resumableWorker(p){
 let current,expiry,sequence=0,reply='',output='',closed=false
 function stop(){
  closed=true
  clearTimeout(expiry)
  if(p.exitCode===null)p.kill()
 }
 p.stdout.setEncoding('utf8').on('data',chunk=>{
  output+=chunk
  if(output.length>16000000)return stop()
  if(!output.endsWith('\n'))return
  reply=output
  output=''
  current?.write(reply)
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
   expiry=setTimeout(stop,120000)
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
    if(reply)stream.write(reply)
    return
   }
   if(id!==sequence+1||(sequence&&!reply))return stop()
   sequence=id
   reply=''
   p.stdin.write(line.slice(split+1))
  })
  stream.write('{"attached":true}\n')
 }
 function finish(error){
  closed=true
  clearTimeout(expiry)
  if(error&&current&&!current.destroyed)current.stderr.write(error)
  current?.end()
 }
 return {attach,finish}
}
