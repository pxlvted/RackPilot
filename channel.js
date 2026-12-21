 module.exports=async function open(node,run,connect,sessions,onFailure,mode,resumable){
  if(resumable)return require('./resumable-channel')(node,run,connect,sessions,onFailure,mode)
  const c=await connect(node)
  if(!run.active){c.end();throw Error('Stopped')}
  sessions.add(c)
  return new Promise((resolve,reject)=>{
   let pending,buffer='',failure
   function failed(message){
    failure=Error(node.name+' ('+node.host+'): '+message)
    reject(failure);onFailure?.(failure)
    if(pending){clearTimeout(pending.timer);pending.reject(failure);pending=null}
   }
   c.once('close',()=>failed('Worker disconnected'))
   c.exec(JSON.stringify({op:mode==='source'?'model:source':'train',borrow:mode==='borrow',chat:!!run.chat,hf:!!run.repo,id:run.id,name:run.name}),(err,s)=>{
    if(err)return failed(err.message)
    s.on('error',e=>failed(e.message)).on('close',()=>failed('Worker exited. Check Python and PyTorch.'))
    s.stderr.on('data',b=>failed(b.toString().slice(-800)))
    s.on('data',b=>{
     buffer+=b
     if(buffer.length>16000000)return failed('Oversized reply')
     if(!buffer.includes('\n'))return
     try{
      const response=JSON.parse(buffer)
      buffer=''
      if(response.error)return failed(response.error)
      if(!pending)return failed('Unexpected response. Update join-cluster.js.')
      clearTimeout(pending.timer);pending.resolve(response);pending=null
     }catch{failed('Invalid worker response')}
    })
    resolve(msg=>new Promise((ok,no)=>{
     if(failure)return no(failure)
     pending={resolve:ok,reject:no,timer:setTimeout(()=>failed('Worker timed out'),run.repo?3600000:120000)}
     s.write(JSON.stringify(msg)+'\n')
    }))
   })
  })
 }

