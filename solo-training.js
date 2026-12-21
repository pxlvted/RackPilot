// Run the existing sequential Python protocol locally for a single training
// worker. Capture a consistent optimizer snapshot only at a step boundary.
module.exports=function soloTraining(p){
 let pending,buffer='',running=false,waiting,frozen,latest,error
 p.stdout.setEncoding('utf8').on('data',chunk=>{
  buffer+=chunk
  if(buffer.length>16000000)return p.kill()
  if(!buffer.endsWith('\n'))return
  const request=pending
  pending=null
  if(!request)return p.kill()
  try{
   const result=JSON.parse(buffer)
   if(result.error)throw Error(result.error)
   request.resolve(result)
  }catch(e){request.reject(e)}
  buffer=''
 })
 p.once('close',()=>pending?.reject(Error('Worker exited')))
 function python(message){
  return new Promise((resolve,reject)=>{
   if(pending||p.exitCode!==null)throw Error('Worker unavailable')
   pending={resolve,reject}
   p.stdin.write(JSON.stringify(message)+'\n')
  })
 }
 function publish(){
  if(!waiting)return
  const {resolve,reject}=waiting
  waiting=null
  if(error)return reject(error)
  frozen=latest.layers
  const {layers,...report}=latest
  resolve(report)
 }
 async function train({step,steps,layers,id,corpus,weights}){
  const data=layers?null:Buffer.from(corpus,'base64')
  while(step<steps){
   let loss,gru
   if(layers){
    ;({loss}=await python({op:'forward',sample:id+'-'+step}))
    await python({op:'step'})
   }else{
    const batch=Array.from({length:8},()=>{
     const offset=Math.floor(Math.random()*(data.length-48))
     return Array.from(data.subarray(offset,offset+49))
    })
    const result=await python({op:'batch',weights,data:batch})
    loss=result.loss
    gru=await python({op:'update',gradient:result.gradient})
    weights=gru.weights
   }
   step++
   if(!Number.isFinite(loss))throw Error('Invalid training loss')
   if(waiting||step===steps){
    const snapshot=[]
    for(let layer=0;layer<layers;layer++)snapshot.push(await python({op:'recovery',layer}))
    latest={step,loss,gru,layers:snapshot}
    publish()
   }
  }
 }
 function request(message){
  if(message.op==='soloLayer')return frozen[message.layer]
  if(message.op!=='solo'&&message.op!=='soloProgress')return python(message)
  return new Promise((resolve,reject)=>{
   waiting={resolve,reject}
   if(message.op==='solo'){
    running=true
    train(message).catch(e=>{error=e}).finally(()=>{running=false;publish()})
   }else if(!running)publish()
  })
 }
 return {request,busy:()=>running}
}
