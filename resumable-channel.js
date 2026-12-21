const {randomUUID}=require('node:crypto')
module.exports=function open(node,run,connect,sessions,onFailure,mode){
 const command={op:mode==='source'?'model:source':'train',session:randomUUID(),borrow:mode==='borrow',chat:!!run.chat,hf:!!run.repo,id:run.id,name:run.name}
 return new Promise((resolve,reject)=>{
  let client,stream,pending,failure,retry,deadline,sequence=0,attempt=0
  function finish(message){
   if(failure)return
   failure=Error(node.name+' ('+node.host+'): '+message)
   clearTimeout(retry)
   clearTimeout(deadline)
   clearTimeout(pending?.timer)
   pending?.reject(failure)
   reject(failure)
   if(stream&&!stream.destroyed)stream.end('end\n',()=>client.end())
   else client?.end()
   if(message!=='Stopped')onFailure?.(failure)
  }
  sessions.add({end:()=>finish('Stopped')})
  function request(msg){
   if(failure)return Promise.reject(failure)
   if(pending)return Promise.reject(Error('Concurrent worker requests'))
   const line=(++sequence)+' '+JSON.stringify(msg)+'\n'
   return new Promise((ok,no)=>{
    pending={line,resolve:ok,reject:no,timer:setTimeout(()=>finish('Worker timed out'),run.repo?3600000:120000)}
    stream?.write(line)
   })
  }
  async function dial(resume){
   if(failure||!run.active)return finish('Stopped')
   const epoch=++attempt
   const valid=()=>!failure&&epoch===attempt
   function lost(){
    if(!valid())return
    attempt++
    stream=null
    client?.end()
    deadline??=setTimeout(()=>finish('Worker disconnected'),90000)
    retry=setTimeout(()=>dial(true),1500)
   }
   let c
   try{c=await connect(node)}catch(e){
    if(!resume)return finish(e.message)
    return lost()
   }
   if(!valid()||!run.active){c.end();return finish('Stopped')}
   client=c
   c.once('close',lost).once('error',lost)
   deadline??=setTimeout(()=>finish('Worker disconnected'),90000)
   c.exec(JSON.stringify({...command,resume}),(err,s)=>{
    if(!valid())return
    if(err)return lost()
    let buffer=''
    s.once('error',lost).once('close',lost)
    s.stderr.on('data',b=>{if(valid())finish(b.toString().slice(-800))})
    s.setEncoding('utf8').on('data',chunk=>{
     if(!valid())return
     buffer+=chunk
     if(buffer.length>16000000)return finish('Oversized reply')
     if(!buffer.endsWith('\n'))return
     let result
     try{result=JSON.parse(buffer)}catch{return finish('Invalid worker response')}
     buffer=''
     if(result.error)return finish(result.error)
     if(!stream){
      if(!result.attached)return finish('Worker disconnected')
      clearTimeout(deadline)
      deadline=null
      stream=s
      if(pending)s.write(pending.line)
      resolve(request)
      return
     }
     if(!pending)return finish('Unexpected worker reply')
     clearTimeout(pending.timer)
     pending.resolve(result)
     pending=null
    })
   })
  }
  dial(false)
 })
}
