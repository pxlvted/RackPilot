const {read,save}=require('./common')
const library=require('./model-store')
const {randomUUID}=require('node:crypto')
const file='model-cards.json'
module.exports=function modelCards(nodes,connect,api,forget=()=>{}){
 const cards=read(file,[])
 const deleting=new Set()
 function runs(c){
  return new Set([c.run,c.installed?.id,c.output?.id,...(c.previous||[]),...(c.attempts||[])].filter(Boolean))
 }
 for(const c of cards){
  c.installed??=c.retry?{id:c.run}:c.output
  if(!c.exports){
   c.exports=[]
   if(c.output?.pin)c.exports.push({id:c.output.id,pin:c.output.pin})
   if(c.retry&&c.pin)c.exports.push({id:c.run,pin:c.pin})
   for(const id of c.previous||[]){
    if(c.pin&&require('./pool').objects().some(o=>o.id===id&&o.name==='adapter_config.json'))c.exports.push({id,pin:c.pin})
   }
  }
 }
 function blocked(id){
  return !!id&&cards.some(c=>(c.deleting||deleting.has(c))&&runs(c).has(id))
 }
 function publish(c,format){
  if(c.installed&&c.installed.id!==c.run)c.previous=[...(c.previous||[]),c.installed.id]
  c.installed={id:c.run,format}
 }
 function register(run){
  if(cards.some(c=>c.run===run.id))return
  const format=run.repo?undefined:run.scratch==='q4'?'gguf':'pt'
  const installed={id:run.id,format}
  const card={id:randomUUID(),name:run.name,description:'',run:run.id,base:run.repo,
   scratch:run.repo?false:run.scratch||true,steps:run.steps,status:'Ready',installed,
   output:format?installed:undefined,trainingLog:run.log}
  save(file,[...cards,card])
  cards.push(card)
 }
 function identify(id){
  if(!id)return
  if(blocked(id))return {previous:true}
  const c=cards.find(c=>c.installed?.id===id||c.previous?.includes(id))
  if(c)return {title:c.name,previous:c.installed.id!==id}
 }
 let busy=false,preparing,cancel
 function record(c,message){
  c.log=[...(c.log||[]).slice(-199),new Date().toISOString()+' '+message]
 }
 function persist(){save(file,cards)}
 async function source(pin,fn){
  const n=nodes.find(n=>n.pin===pin)
  if(!n)throw Error('Model storage server unavailable')
  const sessions=new Set()
  try{
   const send=await require('./channel')(n,{active:true,repo:true},connect,sessions,null,'source')
   return await fn(send)
  }finally{for(const c of sessions)c.end()}
 }
 async function finish(c){
  busy=true
  c.active=true
  try{
   const pool=require('./pool')
   while(true){
    const r=await api({op:'progress'})
    if(r.id===c.run){
     c.trainingLog=r.log
     if(c.status!==r.status+' - '+r.step+'/'+r.steps){
      c.status=r.status+' - '+r.step+'/'+r.steps
      if(!r.log)record(c,c.status)
     }
    }
    if(r.id!==c.run||!r.active){
     if(r.id===c.run&&r.status!=='Completed')throw Error(r.reason||r.status)
     break
    }
    await new Promise(resolve=>setTimeout(resolve,2500))
   }
   if(c.scratch){
    const format=c.scratch==='q4'?'gguf':'pt'
    if(!pool.objects().some(o=>o.id===c.run&&o.name==='model.'+format))throw Error('Missing trained model')
    publish(c,format)
    c.output={id:c.run,format}
    c.status='Ready'
    return
   }
   if(!pool.objects().some(o=>o.id===c.run&&o.name==='adapter_config.json'))throw Error('Missing trained adapter')
   publish(c)
   if(!c.pin){
    delete c.output
    c.status='Ready'
    return
   }
   c.status='Exporting GGUF'
   record(c,c.status)
   c.retry=true
   persist()
   const config=JSON.parse(await pool.get(c.run,'adapter_config.json'))
   const weights=await pool.get(c.run,'adapter_model.safetensors')
   c.exports??=[]
   if(!c.exports.some(x=>x.id===c.run)){
    pool.invalidate(c.pin)
    const target=await pool.localFolder(c.pin,'models')
    c.exports.push({id:c.run,pin:c.pin,target})
    persist()
   }
   await source(c.pin,async send=>{
    if((await send({op:'artifact',id:c.run})).ready)return
    await send({op:'resolve',repo:config.base_model_name_or_path,revision:config.revision})
    for(let i=0;i<weights.length;i+=3000000)
     await send({op:'adapter',data:weights.subarray(i,i+3000000).toString('base64')})
    if(!(await send({op:'convert',id:c.run})).ready)throw Error('Incomplete export')
   })
   c.status='Ready'
   c.output={id:c.run,pin:c.pin}
   c.retry=false
  }catch(e){c.status='Failed · '+e.message}
  finally{record(c,c.status.startsWith("Failed")?"Build failed":c.status);busy=false;c.active=false;persist()}
 }
 async function handle(a,user){
  if(a.op==='cards:list')return {cards:cards.map(c=>c===preparing?{...c,active:true,preparing:!!cancel}:c),store:library.settings(nodes,'')}
  const c=cards.find(x=>x.id===a.id)
  if(a.id&&!c)throw Error('Unknown card')
  if(a.op==='cards:stop'){
   if(!cancel||preparing!==c)throw Error('Preparation has ended')
   cancel.abort()
   return {}
  }
  if(deleting.has(c)||c?.deleting&&a.op!=='cards:delete')throw Error('Retry model deletion first.')
  if(c?.active||preparing&&c===preparing)throw Error('Model is busy')
  if(a.op==='cards:delete'){
   if(!c)throw Error('Unknown card')
   const ids=runs(c)
   if(c.run!==a.run)throw Error('Model changed. Refresh and confirm deletion again.')
   if(cards.some(other=>other!==c&&[...runs(other)].some(id=>ids.has(id))))throw Error('Another model uses these training files.')
   deleting.add(c)
   try{
    if(ids.size){
     const training=await api({op:'progress'}),chat=await api({op:'chat:state'})
     if(training.active&&(ids.has(training.id)||ids.has(training.parent)))throw Error('Finish training before deleting this model.')
     if(chat.active&&(ids.has(chat.adapter)||ids.has(chat.trained?.id)||!chat.repo&&!chat.trained))
      throw Error('Unload this model in Chat before deleting it.')
     await require('./pool').deleteRuns(ids,c.exports||[],()=>{
      c.deleting=true
      persist()
     })
     forget(ids)
    }
    save(file,cards.filter(card=>card!==c))
    cards.splice(cards.indexOf(c),1)
    return {deleted:true}
   }finally{deleting.delete(c)}
  }
  if(a.op==='cards:save'){
   const {name,description,repo=''}=a
   if(typeof name!=='string'||!name.trim()||name.length>80||typeof description!=='string'||description.length>32000)throw Error('Check name and Markdown length')
   if(typeof repo!=='string'||repo.length>160||repo&&(!/^[\w.-]+\/[\w.-]+$/.test(repo)||repo.includes('..')))throw Error('Invalid repository')
   if(!c&&repo&&cards.some(x=>x.repo===repo))throw Error('Refresh to edit this model')
   if(c)Object.assign(c,{name:name.trim(),description})
   else cards.push({id:randomUUID(),name:name.trim(),description,repo})
   persist()
   return {}
  }
  if(!c||busy)throw Error('Choose a saved card and finish any active build first.')
  if(a.op==='cards:retry'&&c.retry){finish(c);return {}}
  if(a.op!=='cards:train'||!c.description.trim())throw Error('Save a model brief first.')
  const parent=c.installed
  const requested=typeof a.repo==='string'?a.repo.trim():a.repo
  const repo=parent?(parent.format?'':c.repo||c.base):c.repo||requested
  if(parent&&(!parent.format&&!repo||requested&&requested!==repo||a.parent!==parent.id))
   throw Error('Fine-tune the installed version. Refresh the model card first.')
  if(repo!==undefined&&repo!==''&&(typeof repo!=='string'||!/^[a-zA-Z0-9][\w.-]*\/[a-zA-Z0-9][\w.-]*$/.test(repo)||repo.includes('..')||repo.includes('--')||repo.length>160))throw Error('Use a Hugging Face owner/model ID')
  const store=repo&&library.server(nodes)
  if(repo&&(!store&&!parent||store&&store.pin!==a.pin))throw Error('Check model storage and reopen training.')
  if((await api({op:'progress'})).active||busy||c.active||deleting.has(c)||c.deleting)throw Error('Training already active')
  if(!cards.includes(c))throw Error('Card was deleted')
  busy=true
  preparing=c
  try{
   const automatic=a.steps==null||a.steps===''
   if(!Array.isArray(a.pins)||!a.pins.length||new Set(a.pins).size!==a.pins.length||a.pins.some(pin=>!nodes.some(n=>n.pin===pin))||(!automatic&&(!Number.isInteger(a.steps)||a.steps<1||a.steps>500000)))throw Error('Check training workers and steps')
   if(a.description!==c.description)throw Error('Brief changed. Refresh before sending it.')
   cancel=new AbortController()
   const {signal}=cancel
   c.log=[]
   delete c.trainingLog
   c.status='Preparing examples'
   record(c,c.status)
   prepare().catch(e=>{
    busy=false
    c.status=signal.aborted?'Stopped':'Failed - '+e.message
    record(c,signal.aborted?'Stopped':'Preparation failed')
    try{persist()}catch{c.status='Failed - Could not save build status'}
   }).finally(()=>{if(preparing===c){preparing=null;cancel=null}})
   return {}
   async function prepare(){
    let examples,delay=2,count=0
    while(!examples){
     signal.throwIfAborted()
     try{
      examples=await require('./assistant').examples(user,c.description,a.revision,automatic?undefined:a.steps,!!repo,a.pins.length,signal)
     }catch(e){
      signal.throwIfAborted()
      if(/Check your provider in User settings|Private providers require/.test(e.message))throw e
      c.status='Provider failed'+(e.status?' (HTTP '+e.status+')':'')+' - retry '+(++count)+' in '+delay+'s'
      record(c,c.status)
      await require('node:timers/promises').setTimeout(delay*1000,null,{signal})
      delay=Math.min(60,delay*2)
      c.status='Preparing examples'
     }
    }
    signal.throwIfAborted()
    cancel=null
    const {text,steps}=examples
    c.status='Starting training'
    record(c,c.status+' - '+steps+' steps')
    const run=await api({op:'train',chatTraining:!!repo,parent:parent?.id,repo:repo||undefined,pins:a.pins,steps,scratch:repo||parent?.format==='pt'?undefined:'q4',allowCPU:a.allowCPU,name:c.name,text})
    if(c.run)c.attempts=[...(c.attempts||[]),c.run]
    Object.assign(c,{active:true,pin:repo?store?.pin:undefined,run:run.id,base:repo,scratch:repo?false:parent?.format==='pt'?true:'q4',steps,status:'Training',retry:false})
    persist()
    finish(c)
   }
  }catch(e){busy=false;preparing=null;throw e}
 }
 async function download(id,variant,res){
  const card=cards.find(c=>c.output?.id===id)
  const output=card?.output
  if(blocked(id))throw Error('Deletion in progress')
  if(!output)throw Error('Unknown export')
  const filename=encodeURIComponent(card.name.toWellFormed().replace(/[\\/<>:"|?*]/g,'_')).replace(/'/g,'%27')
  if(output.format==='pt'||output.format==='gguf'){
   if(variant!==(output.format==='pt'?'pt':'Q4_0'))throw Error('Unknown format')
   const data=await require('./pool').get(id,'model.'+output.format)
   res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':data.length,'Content-Disposition':"attachment; filename*=UTF-8''"+filename+(output.format==='pt'?'.pt':'-Q4_0.gguf')})
   return res.end(data)
  }
  if(variant==='pt'||variant==='Q4_0')throw Error('Unknown format')
  await source(output.pin,async send=>{
   const {size}=await send({op:'artifact',id,variant})
   if(!Number.isSafeInteger(size)||size<=4)throw Error('Missing file')
   res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':size,'Content-Disposition':"attachment; filename*=UTF-8''"+filename+'-'+variant+'.gguf'})
   for(let offset=0;offset<size;){
    if(res.destroyed)return
    const chunk=Buffer.from((await send({op:'read',name:variant,offset})).data,'base64')
    if(!chunk.length||offset+chunk.length>size)throw Error('Invalid file')
    offset+=chunk.length
    await new Promise((ok,no)=>res.write(chunk,e=>e?no(e):ok()))
   }
   res.end()
  })
 }
 return {handle,download,register,identify,blocked,busy:()=>busy,resume(){const c=cards.find(x=>x.active);if(c)finish(c)}}
}
