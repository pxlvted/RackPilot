const {randomUUID}=require('node:crypto')
module.exports=function open(node,run,connect,sessions,onFailure,mode){
 const command={op:mode==='source'?'model:source':'train',session:randomUUID(),borrow:mode==='borrow',chat:!!run.chat,hf:!!run.repo,id:run.id,name:run.name}
 return new Promise((resolve,reject)=>{
  let autonomous=false,client,stream,pending,failure,retry,deadline,sequence=0,attempt=0
  // Reattach only to this exact session to deliver a stop issued offline.
  // A replacement job will reject the previous random session identifier.
  async function stopDetached(){
   let c
   try{
    c=await connect(node)
    await new Promise((ok,no)=>{
     const timer=setTimeout(no,30000)
     c.once('close',()=>{clearTimeout(timer);no()})
     c.exec(JSON.stringify({...command,resume:true}),(err,s)=>{
      if(err)return no()
      let reply=''
      s.on('error',no).on('data',chunk=>{
       reply+=chunk
       if(!reply.endsWith('\n'))return
       if(reply.includes('"attached":true'))s.end('end\n')
       else if(reply.includes('"error"'))ok()
       else no()
      }).once('end',()=>{if(reply)ok();else no()})
     })
    })
   }catch{
    setTimeout(stopDetached,10000).unref()
   }finally{c?.end()}
  }
  function finish(message){
   if(failure)return
   failure=Error(node.name+' ('+node.host+'): '+message)
   clearTimeout(retry)
   clearTimeout(deadline)
   clearTimeout(pending?.timer)
   pending?.reject(failure)
   reject(failure)
   if(stream&&!stream.destroyed)stream.end('end\n',()=>client.end())
   else{
    client?.end()
    if(autonomous&&message==='Stopped')stopDetached()
   }
   if(message!=='Stopped')onFailure?.(failure)
  }
  sessions.add({end:()=>finish('Stopped')})
  function timeout(){return setTimeout(()=>finish('Worker timed out'),run.repo?3600000:600000)}
  function transmit(s,line){
   require('./bandwidth').write(s,line,node,()=>stream===s&&!failure).catch(()=>s.destroy())
  }
  function request(msg){
   if(failure)return Promise.reject(failure)
   if(pending)return Promise.reject(Error('Concurrent worker requests'))
   if(msg.op==='solo'){
    autonomous=true
    clearTimeout(deadline)
    deadline=null
   }
   const line=(++sequence)+' '+JSON.stringify(msg)+'\n'
   return new Promise((ok,no)=>{
    pending={line,resolve:ok,reject:no,timer:stream?timeout():null}
    if(stream)transmit(stream,line)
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
    clearTimeout(pending?.timer)
    client?.end()
    if(!autonomous)deadline??=setTimeout(()=>finish('Worker disconnected'),90000)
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
   if(!autonomous)deadline??=setTimeout(()=>finish('Worker disconnected'),90000)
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
      request.solo=result.solo
      if(pending){pending.timer=timeout();transmit(s,pending.line)}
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
