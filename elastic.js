const open=require('./channel')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const owners=new Map()
const network=/disconnected|offline|timed out|ECONN|EHOST|ENET|socket|not connected|channel open failure|worker exited/i
const capacity=/room for|free VRAM|free GPU|out of memory|no two workers|fewer decoder|CUDA unavailable|node is busy/i

// Only original participants and machines paired after launch are candidates.
module.exports=function elastic(run,nodes,selected,connect,probe,execute,limit=Infinity){
 const resumable=new WeakSet()
 const original=new Set(selected.map(n=>n.pin))
 const excluded=new Set(run.excludedPins||nodes.filter(n=>!original.has(n.pin)).map(n=>n.pin))
 run.excludedPins=[...excluded]
 const held=new Set(),cooldown=new Map()
 let active=[],connections=new Set(),generation=0,interrupted=false,changed=false,checking=false
 let wake,monitor
 const signal=()=>{wake?.();wake=null}
 const close=()=>{
  generation++
  for(const c of connections)c.end()
  connections=new Set()
  signal()
 }
 function stop(){
  clearInterval(monitor)
  close()
  for(const pin of held)if(owners.get(pin)===run.id)owners.delete(pin)
 }
 function eligible(){
  return nodes.filter(n=>!excluded.has(n.pin)&&(!owners.has(n.pin)||owners.get(n.pin)===run.id)&&
   !(cooldown.get(n.pin)>Date.now())).sort((a,b)=>Number(original.has(b.pin))-Number(original.has(a.pin)))
 }
 function reserve(n){
  if(owners.has(n.pin)&&owners.get(n.pin)!==run.id)return false
  held.add(n.pin);owners.set(n.pin,run.id);return true
 }
 function maxNodes(){return Math.min(limit,run.layerCount||Infinity)}
 async function available(list){
  const result=await Promise.all(list.map(async n=>{
   try{
    const status=await probe(n,{op:'status'})
    if(status.resumable)resumable.add(n);else resumable.delete(n)
    if((run.trained&&!status.scratchChat)||!status.elastic||status.job?.running)return null
    return n
   }catch{return null}
  }))
  return result.filter(Boolean)
 }
 async function poll(){
  if(checking||!run.active||changed||!active.length)return
  const epoch=generation
  checking=true
  try{
   const old=new Set(active.map(n=>n.pin))
   const missing=active.some(n=>!nodes.includes(n))
   const extra=active.length<maxNodes()?await available(eligible().filter(n=>!old.has(n.pin))):[]
   if(epoch!==generation||!run.active)return
   if(missing||extra.some(reserve)){changed=true;signal()}
  }finally{checking=false}
 }
 const ctl={
  stop,
  boundary(){if(!run.active||interrupted||changed)throw Error('Rebalance')},
  wait(){return new Promise(resolve=>{wake=resolve;if(changed||interrupted||!run.active)signal()})},
  signal,
  ready(){run.reason='';run.recoveries=run.recoveries||0}
 }
 async function loop(){
  if(selected.some(n=>owners.has(n.pin)))throw Error('A selected computer is already reserved')
  selected.forEach(reserve)
  let initial=!run.restored
  monitor=setInterval(poll,3000)
  try{
   while(run.active){
    interrupted=false;changed=false
    if(initial){
     const reports=await Promise.all(selected.map(n=>probe(n,{op:'status'}).catch(()=>null)))
     reports.forEach((r,i)=>{if(r?.resumable)resumable.add(selected[i])})
     if(run.trained&&reports.some(r=>r&&!r.scratchChat))throw Error('Update the selected worker to run scratch models.')
     if(reports.some(r=>r&&!r.elastic))throw Error('Update join-cluster.js on each selected computer to enable recovery.')
     if(reports.some(r=>r?.job?.running))throw Error('A selected computer is busy')
     active=selected.filter((_,i)=>reports[i])
    }else{
     active=(await available(eligible())).slice(0,maxNodes()).filter(reserve)
    }
    if(!run.active)return
    if(!active.length){
     initial=false;run.status='Waiting for workers';run.reason='No available workers. Retrying automatically.'
     await sleep(3000);continue
    }
    run.pins=active.map(n=>n.pin);run.names=active.map(n=>n.name)
    run.status=initial?'Connecting':'Redistributing'
    const epoch=generation
    try{
     const store=run.repo&&require('./model-store').server(nodes)
     const workers=await Promise.all(active.map(n=>open(n,run,connect,connections,e=>{
      if(generation!==epoch||!run.active||!network.test(e.message))return
      interrupted=true;signal()
     },store?'borrow':undefined,resumable.has(n))))
     if(store)await require('./model-store').distribute(run,store,active,workers,connect,connections,probe,ctl.boundary)
     await execute(workers,ctl)
     return
    }catch(e){
     if(!run.active)return
     if(e.checkpoint)throw e
     const lost=interrupted||network.test(e.message)
     const extra=active.filter(n=>!original.has(n.pin))
     if(!lost&&e.message!=='Rebalance'&&!capacity.test(e.message)&&!extra.length&&initial)throw e
     if(!lost&&e.message!=='Rebalance'&&extra.length){
      const bad=extra.find(n=>e.message.includes(n.host))||extra.at(-1)
      cooldown.set(bad.pin,Date.now()+120000)
      held.delete(bad.pin);owners.delete(bad.pin)
     }
     run.recoveries=(run.recoveries||0)+1
     run.reason=e.message==='Rebalance'?'Cluster membership changed. Restoring the last committed state.':e.message
     run.status=capacity.test(e.message)?'Waiting for capacity':'Redistributing'
     delete run.stages;delete run.devices
     active=[];close();initial=false
     await sleep(capacity.test(e.message)?8000:1500)
    }
   }
  }finally{stop()}
 }
 return {ctl,done:loop()}
}
