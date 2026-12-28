 // Only dashboard listings use cached reports. Scheduling and safety checks
 // always contact the worker directly.
module.exports=function workerStatus(probe,now=Date.now,wait=2000){
 const states=new WeakMap()
 function remember(node,report){
  if(!report?.name||report.error)return
  const {log,...snapshot}=report
  states.set(node,{snapshot,seen:now()})
 }
 async function list(node){
  let state=states.get(node)
  if(!state)states.set(node,state={})
  if(!state.pending){
   state.pending=Promise.resolve().then(()=>probe(node)).then(report=>{
    if(!report?.name||report.error)throw Error('Invalid worker status')
    state.snapshot=report
    state.seen=now()
    return true
   }).catch(()=>false)
  }
  // Keep a slow probe until a poll consumes its result, even if it
  // finishes between refreshes.
  const pending=state.pending
  let timer
  const fresh=await Promise.race([pending,new Promise(resolve=>{timer=setTimeout(resolve,wait)})])
  clearTimeout(timer)
  if(fresh!==undefined&&state.pending===pending)delete state.pending
  const latest=states.get(node)
  if(latest.snapshot&&now()-latest.seen<120000)
   return {...latest.snapshot,online:true,delayed:!fresh&&latest===state,lastSeen:latest.seen}
  // Keep Workloads visible without reporting an unconfirmed running state.
  if(latest.snapshot?.job)return {online:false,lastSeen:latest.seen,job:{name:latest.snapshot.job.name}}
  return {online:false,checking:fresh===undefined&&!latest.snapshot}
 }
 return {list,remember}
}
