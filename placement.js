const MiB=1024**2
const gib=bytes=>(bytes/1024**3).toFixed(2)+' GiB'

// Evaluate both endpoint roles separately. Interior blocks can be placed in any
// order because each worker budgets for its largest decoder layer.
function plan(devices,n,chat){
 if(!Number.isInteger(n)||n<devices.length||!devices.length)throw Error('Need at least one decoder layer per selected computer')
 const rows=devices.map((d,index)=>{
  const cpu=d.free===null
  if(![d.layerBytes,d.firstBytes,d.lastBytes].every(x=>Number.isSafeInteger(x)&&x>=0)||!d.layerBytes||
     (!cpu&&(!Number.isSafeInteger(d.free)||d.free<0)))throw Error('Invalid worker memory report')
  const reserve=cpu?0:Math.max((chat?384:512)*MiB,Math.ceil(d.free*(chat?0.10:0.15)))
  return {...d,index,cpu,reserve,budget:cpu?Infinity:d.free-reserve}
 })
 const small=rows.find(d=>d.budget<d.layerBytes)
 if(small)throw Error(small.name+' has '+gib(small.free)+' free. One layer plus headroom needs '+gib(small.layerBytes+small.reserve)+'. Free VRAM or deselect this computer.')
 let best,maxFit=0
 for(const first of rows)for(const last of rows){
  if(first===last&&rows.length>1)continue
  const order=rows.length===1?rows:[first,...rows.filter(d=>d!==first&&d!==last),last]
  const stages=order.map(d=>{
   const fixed=(d===first?d.firstBytes:0)+(d===last?d.lastBytes:0)
   return {...d,fixed,count:1,capacity:Math.floor((d.budget-fixed)/d.layerBytes)}
  })
  if(stages.some(d=>d.capacity<1))continue
  const fits=stages.reduce((sum,d)=>sum+d.capacity,0)
  maxFit=Math.max(maxFit,fits)
  if(fits<n)continue
  // Allocate the next whole layer where projected memory pressure is lowest.
  // CPU fallback gets one layer first, then more only if GPUs cannot fit the rest.
  for(let remaining=n-stages.length;remaining>0;remaining--){
   let chosen,score=Infinity
   for(const d of stages){
    if(d.count>=d.capacity)continue
    const cost=d.cpu?1+d.count:(d.fixed+(d.count+1)*d.layerBytes)/d.budget
    if(cost<score){chosen=d;score=cost}
   }
   chosen.count++
  }
  const pressure=stages.map(d=>d.cpu?0:(d.fixed+d.count*d.layerBytes)/d.budget)
  const cpuLayers=stages.reduce((sum,d)=>sum+(d.cpu?d.count:0),0)
  const score=cpuLayers*3+Math.max(...pressure)+pressure.reduce((sum,x)=>sum+x*x,0)/stages.length
  if(!best||score<best.score)best={stages,score}
 }
 if(!best)throw Error(maxFit?'Estimated room for '+maxFit+' of '+n+' layers after reserving memory. Free VRAM, add another computer or choose a smaller model.':'No two workers can fit the input and output weights with a decoder layer. Select larger GPUs or a smaller model.')
 let start=0
 return best.stages.map(d=>{
  const layers=[start,start+=d.count]
  const estimated=d.fixed+d.count*d.layerBytes
  return {index:d.index,name:d.name,device:d.device,free:d.free,estimated,reserve:d.reserve,layers}
 })
}

async function place(run,workers,names,options={}){
 const cfg={op:'init',localOnly:!!run.localOnly,repo:run.repo,count:workers.length,chat:!!run.chat,adapter:!!options.adapter,allowCPU:options.allowCPU===true}
 cfg.chatTraining=!!run.chatTraining
 run.status='Checking model'
 const first=await workers[0]({...cfg,rank:0,revision:run.revision||options.revision,text:'agent compatibility check'})
 if(first.placement!==1)throw Error('Update join-cluster.js on all selected workers for automatic placement.')
 run.revision=first.revision
 run.layerCount=first.numLayers
 const info=[first,...await Promise.all(workers.slice(1).map((w,i)=>w({...cfg,rank:i+1,revision:first.revision})))]
 if(info.some(d=>d.placement!==1||d.numLayers!==first.numLayers||d.revision!==first.revision))
  throw Error('Incompatible agents or model versions. Update join-cluster.js on every selected worker.')
 if(run.chatTraining&&info.some(d=>!d.chatTraining))throw Error('Update all selected workers for chat training.')
 run.status='Loading checkpoint into system RAM'
 await Promise.all(workers.map(w=>w({op:'prepare'})))
 run.status='Measuring free GPU memory'
 const stats=await Promise.all(workers.map(w=>w({op:'memory'})))
 const stages=plan(info.map((d,i)=>({...d,...stats[i],name:names[i]})),first.numLayers,!!run.chat)
 const original=workers.slice()
 stages.forEach((stage,i)=>{workers[i]=original[stage.index]})
 run.stages=stages
 run.devices=stages.map(d=>d.name+' · '+d.device+' · layers '+(d.layers[0]+1)+'–'+d.layers[1]+(d.free===null?'':' · '+gib(d.estimated)+' estimated / '+gib(d.free)+' free at launch'))
 run.status='Placing layers'
 await Promise.all(stages.map((stage,rank)=>workers[rank]({op:'load',rank,layers:stage.layers,
  required:stage.estimated+stage.reserve,text:rank===0?options.text:undefined})))
 return stages
}
module.exports={plan,place}
