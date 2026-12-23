const {randomUUID}=require('crypto')
const {read}=require('./common')
const disk=require('./recovery')
const pool=require('./pool')
function logStep(run,message){
 run.log=[...(run.log||[]).slice(-199),new Date().toISOString()+' '+message]
}
function training(nodes,connect,probe,register=()=>{}){
 let starting=false
 let current=disk.read('training')||read('latest-training',null),control
 if(current?.active)resume(current)
 async function resume(target){
  try{
   let saved={},data
   if(target.remote){
    data=await pool.get(target.id,'corpus.txt')
    const snapshot=pool.objects().find(o=>o.id===target.id&&o.name==='checkpoint.json')
    if(snapshot){
     saved=JSON.parse(await pool.get(target.id,'checkpoint.json'))
     Object.assign(target,snapshot.meta)
    }else if(target.step)throw Error('Missing recovery checkpoint')
   }else{
    ;({saved,data}=disk.recover(target))
    const dataFile=await pool.put(target,'corpus.txt',data)
    if(target.step)await pool.put(target,'checkpoint.json',Buffer.from(JSON.stringify(saved)),{step:target.step,loss:target.loss,revision:target.revision,layerCount:target.layerCount})
    if(target!==current||!target.active)return
    Object.assign(target,{dataFile,remote:true})
    disk.training(target)
   }
   if(!target.active||target!==current)return
   logStep(current,'Restoring step '+current.step)
   current.restored=true;current.status='Restoring from disk'
   train(current,nodes.filter(n=>current.pins.includes(n.pin)),data,saved)
  }catch(e){
   if(target!==current||!target.active)return
   target.reason=e.message
   if(target.remote||e.checkpoint){target.status='Waiting for storage';setTimeout(()=>resume(target),15000).unref()}
   else{target.active=false;target.status='Recovery failed'}
  }
 }
 async function train(run,selected,data,saved={}){
  async function commit(next,loss,completed=run.step+1){
   if(!run.active||current!==run)throw Error('Stopped')
   const state={...run,step:completed,loss}
   if(run.remote){
    const {step,loss,layerCount,revision}=state
    await pool.put(run,'checkpoint.json',Buffer.from(JSON.stringify(next)),{step,loss,layerCount,revision})
    if(!run.active||current!==run)throw Error('Stopped')
   }
   state.storageWarning=run.storageWarning
   logStep(state,'Step '+completed+'/'+run.steps+' saved'+(Number.isFinite(loss)?' - loss '+loss.toFixed(5):''))
   disk.training(state)
   Object.assign(saved,next)
   Object.assign(run,state)
  }
  async function solo(send,ctl,options){
   if(run.step===run.steps)return
   pool.autonomous.add(run)
   let report=await send({op:'solo',id:run.id,step:run.step,steps:run.steps,...options})
   while(run.active){
    if(!Number.isInteger(report.step)||report.step<=run.step||report.step>run.steps||!Number.isFinite(report.loss))
     throw Error('Invalid worker training progress')
    const next={}
    if(options.layers){
     next.layers=[]
     for(let layer=0;layer<options.layers;layer++){
      const snapshot=await send({op:'soloLayer',layer})
      if(Object.keys(snapshot).length!==4)throw Error('Incomplete recovery snapshot')
      next.layers.push(snapshot)
     }
    }else{
     if(!report.gru?.moments||!report.gru.weights)throw Error('Missing optimizer state')
     next.gru=report.gru
    }
    await commit(next,report.loss,report.step)
    if(run.step>=run.steps)return
    ctl.boundary()
    report=await send({op:'soloProgress'})
   }
  }
  async function execute(workers,ctl){
   pool.autonomous.delete(run)
   const corpus=pool.objects().find(o=>o.id===run.id&&o.name==='corpus.txt')
   if(run.pins.some(pin=>!corpus?.locations.some(t=>t.pin===pin)))run.dataFile=await pool.put(run,'corpus.txt',data)
   if(run.repo)return require('./finetune')(run,workers,data,pool,saved,ctl,commit,solo)
   if(run.parent&&!saved.gru){
    const previous=JSON.parse(await pool.get(run.parent,'checkpoint.json'))
    if(!previous.gru?.weights||!previous.gru.moments)throw Error('Missing trained model checkpoint')
    saved.gru=previous.gru
   }
   const ready=await Promise.all(workers.map((send,i)=>send({op:'init',scratch:run.scratch,leader:i===0,resume:i===0?saved.gru:undefined})))
   if(run.scratch&&ready.some(r=>!r.scratch))throw Error('Update all selected workers for scratch GGUF training.')
   run.devices=ready.map(r=>r.device)
   let weights=ready[0].weights
   ctl.ready();run.status='Training'
   if(workers.length===1&&workers[0].solo)await solo(workers[0],ctl,{weights,corpus:data.toString('base64'),layers:0})
   const size=Math.floor(data.length/workers.length)
   for(let step=run.step;step<run.steps;step++){
    ctl.boundary()
    const replies=await Promise.all(workers.map((send,i)=>{
     const batch=Array.from({length:8},(_,j)=>{
      const offset=i*size+Math.floor(Math.random()*(size-48))
      return Array.from(data.subarray(offset,offset+49))
     })
     return send({op:'batch',weights,data:batch})
    }))
    const mean=Buffer.alloc(Buffer.from(weights,'base64').length)
    let loss=0
    for(const reply of replies){
     const g=Buffer.from(reply.gradient,'base64')
     if(g.length!==mean.length||!Number.isFinite(reply.loss))throw Error('Invalid gradient or loss')
     for(let k=0;k<mean.length;k+=4)mean.writeFloatLE(mean.readFloatLE(k)+g.readFloatLE(k)/workers.length,k)
     loss+=reply.loss/workers.length
    }
    const next=await workers[0]({op:'update',gradient:mean.toString('base64')})
    if(!next.moments)throw Error('Missing optimizer state')
    await commit({gru:next},loss);weights=next.weights
   }
   const {checkpoint}=await workers[0]({op:'save'})
   if(!run.active)return
   const bytes=Buffer.from(checkpoint,'base64')
   if(run.scratch&&bytes.toString('ascii',0,4)!=='GGUF')throw Error('Invalid scratch GGUF')
   const file=await pool.put(run,run.scratch?'model.gguf':'model.pt',bytes,{title:run.name})
   if(!run.active)return
   run.file=file;run.status='Completed'
  }
  try{
   const group=require('./elastic')(run,nodes,selected,connect,probe,execute,run.repo?Infinity:Math.floor(data.length/49))
   control=group.ctl
   await group.done
  }catch(e){if(run.active){run.status=e.checkpoint?'Checkpoint failed':'Failed';run.reason=e.message}}
  finally{
   if(run.active)logStep(run,run.status)
   run.active=false
   if(current===run&&run.status!=='Checkpoint failed'&&run.status!=='Stopped'){
    if(run.status==='Completed'){
     try{register(run)}catch(e){run.storageWarning='Could not save model card: '+e.message}
    }
    try{disk.training(run)}catch(e){run.status='Checkpoint failed';run.reason=e.message}
   }
  }
 }
 handle.forget=ids=>{
  disk.forgetTraining(ids)
  if(ids.has(current?.id))current=null
 }
 return handle
 async function handle(a){
  if(a.op==='progress')return current||{}
  if(a.op==='cancel'){
   if(current?.active&&current.id===a.id){
    logStep(current,'Stopped')
    disk.training({...current,active:false,status:'Stopped'})
    current.active=false;current.status='Stopped';control?.stop()
   }
   return current||{}
  }
  if(current?.active)throw Error('A shared run is already active')
  if(!Array.isArray(a.pins)||new Set(a.pins).size!==a.pins.length||a.pins.length===0)throw Error('Select one or more distinct computers')
  const selected=a.pins.map(pin=>nodes.find(n=>n.pin===pin))
  if(selected.includes(undefined))throw Error('Unknown node')
  if(!Number.isInteger(a.steps)||a.steps<1||a.steps>500000)throw Error('Use 1–500,000 steps')
  if(a.repo!==undefined&&(!/^[a-zA-Z0-9][\w.-]*\/[a-zA-Z0-9][\w.-]*$/.test(a.repo)||a.repo.length>160||a.repo.includes('..')))throw Error('Use a Hugging Face owner/model ID')
  const chatTraining=a.chatTraining===true
  if(chatTraining&&!a.repo)throw Error('Choose an instruction-tuned Hugging Face model for chat training')
  const data=Buffer.from(chatTraining?require('./chat-corpus')(a.text):a.text||'')
  if(!chatTraining&&data.length<selected.length*49)throw Error('Provide at least 49 bytes of text per node')
  const next={id:randomUUID(),repo:a.repo,scratch:!a.repo&&a.scratch==='q4'?'q4':undefined,allowCPU:a.allowCPU===true,active:true,name:String(a.name||a.repo||'Shared model').slice(0,80),pins:a.pins,names:selected.map(n=>n.name),status:'Connecting',step:0,steps:a.steps,excludedPins:nodes.filter(n=>!a.pins.includes(n.pin)).map(n=>n.pin)}
  if(chatTraining)next.chatTraining=true
  logStep(next,'Connecting to '+selected.length+' worker(s)')
  if(a.parent){
   const file=next.repo?'adapter_config.json':next.scratch?'model.gguf':'model.pt'
   const source=pool.objects().find(o=>o.id===a.parent&&o.name===file)
   if(!source)throw Error('Trained model unavailable')
   if(next.repo){
    if(source.meta.repo!==next.repo||!source.meta.revision)throw Error('Check the trained base model and revision')
    next.revision=source.meta.revision
   }
   next.parent=source.id
  }
  next.remote=true
  if(starting)throw Error('Training is starting')
  starting=true
  try{next.dataFile=await pool.put(next,'corpus.txt',data)}
  finally{starting=false}
  disk.training(next)
  current=next
  train(current,selected,data)
  return current
 }
}
module.exports=training



