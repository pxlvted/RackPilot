module.exports=async function finetune(run,workers,data,pool,saved,ctl,commit,solo){
 const count=workers.length
 const info=await require('./placement').place(run,workers,run.names,{allowCPU:run.allowCPU,text:data.toString()})
 async function snapshot(previous){
  const next=[]
  await Promise.all(info.map(async(stage,i)=>{
   for(let layer=stage.layers[0];layer<stage.layers[1];layer++){
    const result=await workers[i]({op:'recovery',layer,snapshot:previous?.[layer]})
    if(!previous&&Object.keys(result).length!==4)throw Error('Incomplete recovery snapshot')
    next[layer]=result
   }
  }))
  return next
 }
 if(saved.layers){
  run.status='Restoring optimizer and adapters'
  await snapshot(saved.layers)
 }else if(run.parent){
  run.status='Loading trained adapter'
  await require('./chat').restore(run.parent,workers,info)
 }
 ctl.ready()
 run.status='Fine-tuning LoRA'
 if(count===1&&workers[0].solo)await solo(workers[0],ctl,{layers:run.layerCount})
 for(let step=run.step;step<run.steps;step++){
  ctl.boundary()
  let packet={}
  for(const send of workers)packet=await send({op:'forward',sample:run.id+'-'+step,ids:packet.ids,activation:packet.activation})
  if(!Number.isFinite(packet.loss))throw Error('Missing loss')
  const loss=packet.loss
  for(let i=count-2;i>=0;i--)packet=await workers[i]({op:'backward',gradient:packet.gradient})
  await Promise.all(workers.map(send=>send({op:'step'})))
  await commit({layers:await snapshot()},loss)
 }
 run.status='Saving adapter'
 const header={__metadata__:{format:'pt'}},chunks=[]
 let offset=0
 for(const [i,stage] of info.entries()){
  for(let layer=stage.layers[0];layer<stage.layers[1];layer++){
   const tensors=await workers[i]({op:'export',layer})
   if(Object.keys(tensors).length!==4)throw Error('Incomplete adapter')
   for(const [name,t] of Object.entries(tensors)){
    const b=Buffer.from(t.data,'base64')
    if(b.length!==4*t.shape[0]*t.shape[1]||Object.hasOwn(header,name))throw Error('Invalid adapter')
    header[name]={dtype:'F32',shape:t.shape,data_offsets:[offset,offset+b.length]}
    chunks.push(b);offset+=b.length
   }
  }
 }
 if(!run.active)return
 const json=JSON.stringify(header),metadata=Buffer.from(json.padEnd(Math.ceil(json.length/8)*8))
 const size=Buffer.alloc(8);size.writeBigUInt64LE(BigInt(metadata.length))
 await pool.put(run,'adapter_model.safetensors',Buffer.concat([size,metadata,...chunks]))
 await pool.put(run,'adapter_config.json',Buffer.from(JSON.stringify({
  peft_type:'LORA',task_type:'CAUSAL_LM',base_model_name_or_path:run.repo,revision:run.revision,
  inference_mode:true,r:8,lora_alpha:16,lora_dropout:0,bias:'none',target_modules:['q_proj','v_proj']
 },null,2)),{repo:run.repo,revision:run.revision,title:run.name})
 if(!run.active)return
 run.file='workers://'+run.id;run.status='Completed'
}

