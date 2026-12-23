const fs=require('fs'),path=require('path'),{randomUUID}=require('crypto')
const dir=path.join(require('./common').home,'models')
const disk=require('./recovery'),pool=require('./pool')


function loadSettings(value={},scratch=false){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid load settings')
 const fields={device:['auto','cpu'],threads:[1,64],batch:[1,128]}
 if(!scratch)Object.assign(fields,{context:[1,Number.MAX_SAFE_INTEGER],precision:['auto','float32','float16','bfloat16'],attention:['eager','sdpa'],reserve:[10,75]})
 for(const [key,v] of Object.entries(value)){
  const range=Object.hasOwn(fields,key)&&fields[key]
  if(!range||!(typeof range[0]==='number'?Number.isInteger(v)&&v>=range[0]&&v<=range[1]:range.includes(v)))
   throw Error('Invalid model load setting: '+key)
 }
 return value
}

function folders(){return new Set([dir,...require('./common').read('export-folders',[])])}
function entries(folder){try{return fs.readdirSync(folder)}catch{return []}}
function adapters(){
 const result=pool.objects().filter(o=>o.name==='adapter_config.json').map(o=>({id:o.id,date:new Date(o.date),...o.meta}))
 for(const o of pool.objects()){
  if(o.name!=='model.gguf'&&o.name!=='model.pt')continue
  const format=o.name.slice(6)
  result.push({id:o.id,date:new Date(o.date),format,title:o.meta?.title||(format==='pt'?'Byte GRU':'Scratch Transformer')})
 }
 for(const dir of folders())for(const id of entries(dir)){
  if(!/^[a-f0-9-]{36}$/.test(id))continue
  try{
   const file=path.join(dir,id,'adapter_model.safetensors')
   const cfg=JSON.parse(fs.readFileSync(path.join(dir,id,'adapter_config.json')))
   if(cfg.r===8&&cfg.lora_alpha===16)result.push({id,repo:cfg.base_model_name_or_path,revision:cfg.revision,date:fs.statSync(file).mtime})
  }catch{}
 }
 return result.sort((a,b)=>b.date-a.date)
}
async function restore(id,workers,info){
 const dir=[...folders()].find(folder=>entries(folder).includes(id))
 const remote=pool.objects().some(o=>o.id===id&&o.name==='adapter_model.safetensors')
 if(!dir&&!remote)throw Error('Adapter unavailable. Check the export drive.')
 const bytes=remote?await pool.get(id,'adapter_model.safetensors'):fs.readFileSync(path.join(dir,id,'adapter_model.safetensors'))
 const offset=8+Number(bytes.readBigUInt64LE())
 const header=JSON.parse(bytes.subarray(8,offset))
 for(const [i,stage] of info.entries()){
  for(let layer=stage.layers[0];layer<stage.layers[1];layer++){
   const weights={}
   for(const [name,t] of Object.entries(header)){
    if(!name.includes('.layers.'+layer+'.'))continue
    const [start,end]=t.data_offsets
    weights[name]=bytes.subarray(offset+start,offset+end).toString('base64')
   }
   await workers[i]({op:'restore',layer,weights})
  }
 }
}
module.exports=function chat(nodes,connect,probe,identify=()=>{}){
 function models(){
  return adapters().map(m=>({...m,...identify(m.id)})).filter(m=>!m.previous)
 }
 let session=disk.read('chat')
 let writing=Promise.resolve(),starting=false,published
 function checkpoint(s){
  if(!s.active||session!==s)return
  const {ctl,...state}=s
  const data=Buffer.from(JSON.stringify(state))
  writing=writing.catch(()=>{}).then(async()=>{
   if(!s.active||session!==s)return
   await pool.put(s,'chat.json',data)
   if(s.active&&session===s){
    published=JSON.parse(data)
    s.savedAt=Date.now()
    disk.metadata('chat',{active:true,remote:true,id:s.id,repo:s.repo,savedAt:s.savedAt})
   }
  })
  return writing
 }
 if(session?.active)resume(session)
 async function resume(pointer){
  pointer.status='Restoring from storage'
  try{
   const restored=pointer.remote?JSON.parse(await pool.get(pointer.id,'chat.json')):pointer
   if(session!==pointer||!pointer.active)return
   published=JSON.parse(JSON.stringify(restored))
   session=restored
   session.restored=true;session.status='Restoring from disk'
   if(session.pending?.reply)session.pending.reply=session.messages.at(-1)
   load(session,nodes.filter(n=>session.pins.includes(n.pin)),session,session.adapter?{id:session.adapter,revision:session.revision}:null)
  }catch(e){
   if(session===pointer&&pointer.active){
    pointer.status='Waiting for storage';pointer.reason=e.message
    setTimeout(()=>{if(session===pointer&&pointer.active)resume(pointer)},15000).unref()
   }
  }
 }
 function close(s,err){
  if(!s.active)return
  s.active=false;s.status=err?'Failed':'Unloaded';s.reason=err?.message
  s.ctl?.stop()
  if(err&&!err.checkpoint&&session===s){
   try{disk.metadata('chat',{active:false,id:s.id,status:s.status,reason:s.reason})}catch(e){s.reason=e.message}
  }
 }
 function load(s,selected,a,adapter){
  async function execute(workers,ctl){
   if(s.trained){
    s.status='Loading trained model'
    const {id,format}=s.trained
    const bytes=await pool.get(id,'model.'+format)
    const ready=await workers[0]({op:'host',settings:s.settings,format,checkpoint:bytes.toString('base64')})
    if(Object.keys(s.settings||{}).length&&!ready.loadSettings)throw Error('Update the worker to configure model loading.')
    s.devices=[ready.device]
   }else{
    const info=await require('./placement').place(s,workers,s.names,{allowCPU:a.allowCPU,adapter:!!adapter,revision:adapter?.revision})
    if(adapter){s.status='Applying adapter';await restore(adapter.id,workers,info)}
   }
   ctl.ready()
   await checkpoint(s)
   while(s.active){
    ctl.boundary()
    if(!s.pending){s.status='Ready';await ctl.wait();continue}
    s.status='Generating'
    await generate(s,workers,ctl,s.pending)
    s.pending=null
    await checkpoint(s)
   }
  }
  const group=require('./elastic')(s,nodes,selected,connect,probe,execute,s.trained?1:Infinity)
  s.ctl=group.ctl
  group.done.catch(e=>close(s,e))
 }
 async function generate(s,workers,ctl,a){
  const first=workers[0]
  if(!a.prompt){
   const turns=[...s.messages,{role:'user',content:a.text.trim()}]
   const prompt=await first({op:'prompt',messages:turns,maxTokens:a.maxTokens})
   if(prompt.problem){s.reason=prompt.problem;return}
   a.prompt=prompt.ids
   a.reply={role:'assistant',content:''}
   s.messages=[...turns,a.reply]
   await checkpoint(s)
  }
  let packet,reset=true
  async function pass(ids){
   ctl.boundary()
   let activation
   for(const w of workers){
    packet=await w({op:'infer',ids,activation,length:ids.length,reset,temperature:a.temperature})
    activation=packet.activation
   }
   reset=false
  }
  // Rebuild attention caches using the exact tokens already shown to the user.
  const prefix=a.prompt.concat(a.ids)
  const batch=s.promptBatch||s.settings?.batch||32
  for(let i=0;i<prefix.length&&!s.stop&&!a.finished;i+=batch)await pass(prefix.slice(i,i+batch))
  while(!s.stop&&!a.finished&&a.ids.length<a.maxTokens&&!packet.done){
   const ids=[...a.ids,packet.token]
   const decoded=await first({op:'detokenize',ids})
   a.ids=ids;a.reply.content=decoded.text;s.tokens=ids.length
   a.finished=decoded.done||s.stop||ids.length===a.maxTokens
   await checkpoint(s)
   if(a.finished)break
   await pass([packet.token])
  }
  if(!a.reply.content.trim()){
   s.messages=s.messages.slice(0,-2)
   s.reason=s.stop?'Stopped before the first token.':'The model returned no visible text. Try an instruction-tuned checkpoint.'
  }
 }
 return async function handle(a){
  if(a.op==='chat:adapters')return models()
  if(a.op==='chat:load'||a.op==='chat:preview'){
   if(session?.active)throw Error('Unload the current model first')
   if(!Array.isArray(a.pins)||a.pins.length===0||new Set(a.pins).size!==a.pins.length)throw Error('Select one or more distinct computers')
   const selected=a.pins.map(pin=>nodes.find(n=>n.pin===pin))
   if(selected.includes(undefined))throw Error('Unknown computer')
   const model=a.adapter?models().find(x=>x.id===a.adapter):null
   if(a.adapter&&!model)throw Error('Trained model unavailable')
   const trained=model?.format?model:undefined,adapter=trained?null:model
   if(trained&&selected.length!==1)throw Error('Select one worker for a scratch model')
   const repo=trained?undefined:adapter?.repo||a.repo
   if(!trained&&(typeof repo!=='string'||!/^\w[\w.-]*\/\w[\w.-]*$/.test(repo)||repo.includes('..')||repo.length>160))throw Error('Enter a Hugging Face owner/model ID')
   if(a.localRevision&&(!/^[a-f0-9]{40,64}$/.test(a.localRevision)||model))throw Error('Invalid cached revision')
   if(a.op==='chat:preview'){
    if(trained)throw Error('Scratch models have fixed placement.')
    const source=require('./model-store').server(nodes)||selected[0]
    const meta=await probe(source,{op:'model:describe',repo,revision:adapter?.revision||a.localRevision,localOnly:!!a.localRevision})
    if(!meta?.layers)throw Error(meta?.error||'Update the model source worker for memory previews.')
    return {...meta,adapter:!!adapter}
   }
   const layout=a.layout
   if(layout!==undefined&&(trained||!Array.isArray(layout)||layout.length!==selected.length||
    new Set(layout.map(d=>d?.pin)).size!==selected.length||
    layout.some(d=>!d||!a.pins.includes(d.pin)||!Number.isSafeInteger(d.count)||d.count<1||typeof d.cpu!=='boolean')))
    throw Error('Assign at least one layer to each selected worker.')
   const next={layout,settings:loadSettings(a.settings,!!trained),chat:true,trained,localOnly:!!a.localRevision,id:randomUUID(),repo,name:'Chat · '+(model?.title||repo),modelName:model?.title,adapter:adapter?.id,revision:adapter?.revision||a.localRevision,active:true,status:'Connecting',messages:[],tokens:0,pins:a.pins,allowCPU:a.allowCPU===true,excludedPins:nodes.filter(n=>!a.pins.includes(n.pin)).map(n=>n.pin)}
   if(starting)throw Error('Model is loading')
   starting=true;session=next
   try{await checkpoint(next)}catch(e){if(session===next)session=null;throw e}finally{starting=false}
   if(session!==next||!next.active)throw Error('Model unloaded')
   load(session,selected,a,adapter)
  }
  const s=session
  if(!s)return {status:'Unloaded',messages:[]}
  if(!['chat:state','chat:load'].includes(a.op)&&a.id!==s.id)throw Error('Chat session changed')
  if(a.op==='chat:unload'){disk.unload();close(s);session=null;return {status:'Unloaded',messages:[]}}
  if(a.op==='chat:stop'&&s.status==='Generating'){s.stop=true;await checkpoint(s)}
  if(a.op==='chat:clear'||a.op==='chat:send'){
   if(s.status!=='Ready')throw Error('Model is not ready')
   s.reason='';s.tokens=0;s.stop=false
   if(a.op==='chat:clear'){s.messages=[];await checkpoint(s)}
   else{
    if(typeof a.text!=='string'||!a.text.trim()||a.text.length>16000||!Number.isInteger(a.maxTokens)||a.maxTokens<1||a.maxTokens>1024||!Number.isFinite(a.temperature)||a.temperature<0||a.temperature>2)throw Error('Check message, temperature and reply length')
    s.status='Generating';s.pending={text:a.text,temperature:a.temperature,maxTokens:a.maxTokens,ids:[]}
    try{await checkpoint(s)}catch(e){s.status='Ready';s.pending=null;throw e}
    s.ctl.signal()
   }
  }
  const {ctl,pending,...state}=s
  state.modelName=identify(s.adapter||s.trained?.id)?.title||s.modelName
  if(state.modelName)state.name='Chat - '+state.modelName
  if(published?.id===s.id){
   state.messages=published.messages
   state.tokens=published.tokens
  }
  state.messages??=[]
  return state
 }
}



module.exports.restore=restore
module.exports.loadSettings=loadSettings
